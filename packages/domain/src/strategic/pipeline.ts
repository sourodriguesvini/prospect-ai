import {
  APPROACH_DEPTH_LABELS,
  LOSS_GROUP_LABELS,
  LOSS_REASON_GROUP,
  LOSS_REASON_LABELS,
  OPPORTUNITY_STAGES,
  OPPORTUNITY_STAGE_LABELS,
  type ApproachDepth,
  type LossGroup,
  type LossReason,
  type OpportunityStage,
  type ProspectDecision,
  type WatchCadence,
} from '@prospector/contracts';
import { AWAITING_REPLY_DAYS, isClosedStage } from '../relationship/rules';

/**
 * Pipeline pelas decisões comerciais (Parte 15): avançar de etapa pede o fato registrado que a
 * etapa supõe, e perder pede um motivo da taxonomia, conferido contra o que foi registrado.
 * Voltar uma etapa (correção) e encerrar como perdida não pedem fato de avanço.
 */

export interface PipelineFacts {
  /** Há estratégia de abordagem gravada para a oportunidade. */
  hasPlan: boolean;
  /** Datas dos contatos feitos registrados (saída). */
  outboundAt: readonly string[];
  /** Datas das respostas registradas (entrada). */
  inboundAt: readonly string[];
  /** Datas das respostas lidas como recusa ou pedido para parar (subconjunto de `inboundAt`). */
  refusalAt?: readonly string[];
  /** Datas das respostas automáticas, como ausência temporária (subconjunto de `inboundAt`). */
  automaticAt?: readonly string[];
}

/** Respostas escritas por alguém da empresa (sem as automáticas). */
const humanReplies = (facts: PipelineFacts) =>
  facts.inboundAt.length - (facts.automaticAt?.length ?? 0);

const DAY_MS = 24 * 60 * 60 * 1000;
const order = (stage: OpportunityStage) => OPPORTUNITY_STAGES.indexOf(stage);
const latest = (dates: readonly string[]) =>
  dates.reduce((max, d) => Math.max(max, Date.parse(d) || 0), 0);

export const NEEDS_CONTACT =
  'Registre o contato feito antes: mensagem criada ou aprovada não conta como contato.';
export const NEEDS_REPLY =
  'Registre em "Conversa" a resposta da empresa (por e-mail, telefone ou pessoalmente) antes: sem resposta registrada não há conversa, reunião, proposta nem venda.';

/** Por que a oportunidade ainda não pode ir para esta etapa (vazio quando pode). */
export function stageAdvanceIssues(
  from: OpportunityStage,
  to: OpportunityStage,
  facts: PipelineFacts,
): string[] {
  if (to === 'lost' || from === to) return [];
  // Voltar dentro das etapas abertas é correção; reabrir confere a etapa de destino.
  const reopening = isClosedStage(from);
  if (!reopening && order(to) < order(from)) return [];
  // Em etapa aberta, só os portões cruzados nesta mudança: uma oportunidade que já passou de
  // "Contatada" antes da regra (ou com respostas fora do prazo de guarda) não fica presa.
  const crosses = (gate: OpportunityStage) =>
    order(to) >= order(gate) && (reopening || order(from) < order(gate));
  const issues: string[] = [];
  if (to === 'approach_ready' && !facts.hasPlan) {
    issues.push(
      `"${OPPORTUNITY_STAGE_LABELS.approach_ready}" pede uma estratégia de abordagem gravada: prepare a abordagem antes.`,
    );
  }
  if (crosses('contacted') && facts.outboundAt.length === 0) issues.push(NEEDS_CONTACT);
  if (crosses('in_conversation') && humanReplies(facts) <= 0) issues.push(NEEDS_REPLY);
  return issues;
}

const NEEDS_THEIR_WORD: ReadonlySet<LossReason> = new Set([
  'declared_no_interest',
  'budget_mismatch',
  'competitor_chosen',
]);

/** Mínimo de contatos feitos para "sem resposta após a cadência": o primeiro e um retorno. */
export const CADENCE_MIN_CONTACTS = 2;

/** O que falta para encerrar como perdida com este motivo (vazio quando pode). */
export function lossReasonIssues(
  reason: LossReason | null,
  detail: string,
  facts: PipelineFacts,
  now: Date,
): string[] {
  if (!reason) return ['Escolha o motivo da perda.'];
  if (reason === 'other' && detail.trim().length < 3) return ['Descreva o motivo da perda.'];
  if (NEEDS_THEIR_WORD.has(reason) && humanReplies(facts) <= 0) {
    return [
      `"${LOSS_REASON_LABELS[reason]}" é algo que a empresa disse: registre a resposta dela antes ou escolha outro motivo (resposta automática não conta).`,
    ];
  }
  if (reason === 'no_reply_after_cadence') {
    if (facts.refusalAt?.length) {
      return [
        `A empresa recusou em resposta registrada: use "${LOSS_REASON_LABELS.declared_no_interest}" ou "${LOSS_REASON_LABELS.communication_restriction}", não falta de resposta.`,
      ];
    }
    const lastOut = latest(facts.outboundAt);
    if (facts.outboundAt.length < CADENCE_MIN_CONTACTS) {
      return [
        `"${LOSS_REASON_LABELS.no_reply_after_cadence}" pede ao menos ${CADENCE_MIN_CONTACTS} contatos feitos registrados (o primeiro e um retorno).`,
      ];
    }
    const automatic = new Set(facts.automaticAt ?? []);
    if (latest(facts.inboundAt.filter((d) => !automatic.has(d))) > lastOut) {
      return ['A empresa respondeu depois do último contato: isto não é falta de resposta.'];
    }
    const days = Math.floor((now.getTime() - lastOut) / DAY_MS);
    if (days < AWAITING_REPLY_DAYS) {
      return [
        `O último contato foi há ${days} dia(s): espere ${AWAITING_REPLY_DAYS} dias sem resposta antes de encerrar por falta de resposta.`,
      ];
    }
  }
  return [];
}

// -----------------------------------------------------------------------------
// Aprendizado (Parte 16): comparação de taxas sem declarar vencedor com pouca amostra
// -----------------------------------------------------------------------------

/** Contatos por grupo abaixo do qual a comparação é só observação. */
export const COMPARISON_MIN_PER_GROUP = 30;
/** Abaixo disto nem a observação faz sentido. */
export const COMPARISON_MIN_TO_SHOW = 5;

export interface RateGroup {
  label: string;
  trials: number;
  successes: number;
}

export interface RateComparison {
  verdict: 'insufficient' | 'exploratory' | 'difference';
  rateA: number | null;
  rateB: number | null;
  /** p-valor bilateral do teste de duas proporções, quando há amostra para calcular. */
  pValue: number | null;
  message: string;
}

/** Função de distribuição da normal padrão (aproximação de Abramowitz e Stegun 7.1.26). */
function normalCdf(z: number): number {
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const poly =
    t *
    (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429))));
  const erf = 1 - poly * Math.exp(-x * x);
  return z >= 0 ? (1 + erf) / 2 : (1 - erf) / 2;
}

const pct = (r: number) => `${Math.round(r * 100)}%`;

/**
 * Compara a taxa de sucesso de dois grupos (por exemplo, resposta positiva por contato feito).
 * Com menos de `COMPARISON_MIN_PER_GROUP` contatos em algum grupo, ou sem diferença
 * estatística (p ≥ 0,05), o resultado é observação exploratória, nunca versão vencedora.
 */
export function compareRates(
  a: RateGroup,
  b: RateGroup,
  minPerGroup: number = COMPARISON_MIN_PER_GROUP,
): RateComparison {
  if (a.trials < COMPARISON_MIN_TO_SHOW || b.trials < COMPARISON_MIN_TO_SHOW) {
    return {
      verdict: 'insufficient',
      rateA: a.trials ? a.successes / a.trials : null,
      rateB: b.trials ? b.successes / b.trials : null,
      pValue: null,
      message: `Ainda são poucos contatos para comparar: ${a.label} teve ${a.trials} e ${b.label} teve ${b.trials} (são precisos ao menos ${COMPARISON_MIN_TO_SHOW} em cada).`,
    };
  }
  const rateA = a.successes / a.trials;
  const rateB = b.successes / b.trials;
  const pooled = (a.successes + b.successes) / (a.trials + b.trials);
  const se = Math.sqrt(pooled * (1 - pooled) * (1 / a.trials + 1 / b.trials));
  const pValue = se === 0 ? 1 : 2 * (1 - normalCdf(Math.abs(rateA - rateB) / se));
  const base = `${a.label}: ${pct(rateA)} de respostas positivas em ${a.trials} contatos; ${b.label}: ${pct(rateB)} em ${b.trials}.`;
  if (a.trials < minPerGroup || b.trials < minPerGroup) {
    return {
      verdict: 'exploratory',
      rateA,
      rateB,
      pValue,
      message: `${base} Por enquanto é só uma pista (observação exploratória): para comparar de verdade, são precisos ${minPerGroup} contatos em cada tipo.`,
    };
  }
  if (pValue >= 0.05) {
    return {
      verdict: 'exploratory',
      rateA,
      rateB,
      pValue,
      message: `${base} A diferença ainda pode ser coincidência.`,
    };
  }
  return {
    verdict: 'difference',
    rateA,
    rateB,
    pValue,
    message: `${base} A diferença dificilmente é coincidência nesta amostra; confirme em outro período antes de mudar o jeito de abordar.`,
  };
}

// -----------------------------------------------------------------------------
// Monitoramento pela decisão (Parte 17)
// -----------------------------------------------------------------------------

const CADENCE_BY_DECISION: Record<ProspectDecision, WatchCadence | null> = {
  prospect_now: 'weekly',
  investigate_more: 'weekly',
  monitor: 'monthly',
  low_priority: 'monthly',
  do_not_prospect: null,
};

/**
 * Frequência de acompanhamento pela decisão do dossiê: prospectar agora e investigar mais pedem
 * olhar semanal; monitorar e baixa prioridade, mensal; "não prospectar" sai da lista. A última
 * perda pesa: restrição de comunicação tira da lista; recusa informada (falta de interesse,
 * orçamento, concorrente) deixa no máximo mensal.
 */
export function watchCadenceForDecision(
  decision: ProspectDecision,
  lastLoss: LossReason | null = null,
): WatchCadence | null {
  const cadence = CADENCE_BY_DECISION[decision];
  if (!cadence || !lastLoss) return cadence;
  const group = LOSS_REASON_GROUP[lastLoss];
  if (group === 'restriction') return null;
  if (group === 'rejection') return 'monthly';
  return cadence;
}

// -----------------------------------------------------------------------------
// Aprendizado das abordagens (Parte 16), leitura observacional
// -----------------------------------------------------------------------------

/** Classificações de resposta que contam como positivas. */
export const POSITIVE_REPLY_CLASSES: ReadonlySet<string> = new Set([
  'interest',
  'info_request',
  'question',
  'proposal_request',
  'meeting_request',
]);

export type ApproachGroupKey = Exclude<ApproachDepth, 'F'> | 'exploratory' | 'legacy';
const GROUP_ORDER: readonly ApproachGroupKey[] = ['A', 'B', 'C', 'D', 'E', 'exploratory', 'legacy'];
export const APPROACH_GROUP_LABELS: Record<ApproachGroupKey, string> = {
  A: APPROACH_DEPTH_LABELS.A,
  B: APPROACH_DEPTH_LABELS.B,
  C: APPROACH_DEPTH_LABELS.C,
  D: APPROACH_DEPTH_LABELS.D,
  E: APPROACH_DEPTH_LABELS.E,
  exploratory: 'Exploratória (sem decisão de prospectar agora)',
  legacy: 'Sem dossiê estratégico',
};

export interface LearningInput {
  opportunities: readonly { id: string; stage: OpportunityStage; lossCode?: LossReason | null }[];
  /** Planos de abordagem válidos (sem descartados); vale o mais recente de cada oportunidade. */
  plans: readonly {
    opportunityId: string;
    createdAt: string;
    strategic?: { exploratory: boolean; depth: ApproachDepth | null } | null;
  }[];
  interactions: readonly {
    opportunityId: string;
    direction: 'inbound' | 'outbound' | string;
    classification?: string | null;
  }[];
}

export interface LearningRow {
  key: ApproachGroupKey;
  label: string;
  prepared: number;
  contacted: number;
  replied: number;
  positive: number;
}

export interface LossSummary {
  group: LossGroup | 'unclassified';
  label: string;
  count: number;
  reasons: [string, number][];
}

/**
 * Por tipo de abordagem (a estratégia em vigor de cada oportunidade): quantas tiveram contato
 * feito, resposta e resposta positiva; as perdas pelo grupo do motivo, sem misturar silêncio com
 * recusa; e a comparação entre os dois tipos com mais contatos (sem vencedor com pouca amostra).
 * As abordagens não foram sorteadas: a diferença pode vir do tipo de empresa.
 */
export function approachLearningOf(input: LearningInput): {
  rows: LearningRow[];
  losses: LossSummary[];
  comparison: RateComparison | null;
} {
  const plans = new Map<string, LearningInput['plans'][number]>();
  for (const p of input.plans) {
    const prev = plans.get(p.opportunityId);
    if (!prev || p.createdAt > prev.createdAt) plans.set(p.opportunityId, p);
  }
  const byOpp = new Map<string, LearningInput['interactions'][number][]>();
  for (const i of input.interactions) {
    byOpp.set(i.opportunityId, [...(byOpp.get(i.opportunityId) ?? []), i]);
  }
  const groups = new Map<ApproachGroupKey, LearningRow>();
  for (const o of input.opportunities) {
    const plan = plans.get(o.id);
    if (!plan) continue;
    const st = plan.strategic;
    const key: ApproachGroupKey = !st
      ? 'legacy'
      : st.exploratory
        ? 'exploratory'
        : st.depth && st.depth !== 'F'
          ? st.depth
          : 'legacy';
    const g = groups.get(key) ?? {
      key,
      label: APPROACH_GROUP_LABELS[key],
      prepared: 0,
      contacted: 0,
      replied: 0,
      positive: 0,
    };
    const items = byOpp.get(o.id) ?? [];
    const inbound = items.filter((i) => i.direction === 'inbound');
    g.prepared += 1;
    if (items.some((i) => i.direction === 'outbound')) g.contacted += 1;
    if (inbound.some((i) => i.classification !== 'out_of_office')) g.replied += 1;
    if (inbound.some((i) => POSITIVE_REPLY_CLASSES.has(i.classification ?? ''))) g.positive += 1;
    groups.set(key, g);
  }
  const rows = GROUP_ORDER.flatMap((k) => {
    const g = groups.get(k);
    return g ? [g] : [];
  });

  const lossGroups = new Map<
    LossSummary['group'],
    { count: number; reasons: Map<string, number> }
  >();
  for (const o of input.opportunities) {
    if (o.stage !== 'lost') continue;
    const group = o.lossCode ? LOSS_REASON_GROUP[o.lossCode] : 'unclassified';
    const g = lossGroups.get(group) ?? { count: 0, reasons: new Map<string, number>() };
    g.count += 1;
    const reason = o.lossCode
      ? o.lossCode === 'other'
        ? 'Outro motivo'
        : LOSS_REASON_LABELS[o.lossCode]
      : 'Motivo escrito à mão (antes da lista)';
    g.reasons.set(reason, (g.reasons.get(reason) ?? 0) + 1);
    lossGroups.set(group, g);
  }
  const losses = [...lossGroups.entries()]
    .sort((a, b) => b[1].count - a[1].count)
    .map(([group, g]) => ({
      group,
      label: group === 'unclassified' ? 'Sem motivo da lista' : LOSS_GROUP_LABELS[group],
      count: g.count,
      reasons: [...g.reasons.entries()].sort((a, b) => b[1] - a[1]),
    }));

  const ranked = rows.filter((r) => r.key !== 'legacy').sort((a, b) => b.contacted - a.contacted);
  const comparison =
    ranked.length >= 2
      ? compareRates(
          { label: ranked[0]!.label, trials: ranked[0]!.contacted, successes: ranked[0]!.positive },
          { label: ranked[1]!.label, trials: ranked[1]!.contacted, successes: ranked[1]!.positive },
        )
      : null;
  return { rows, losses, comparison };
}
