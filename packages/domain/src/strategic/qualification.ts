import {
  ELIMINATORY_RULE_LABELS,
  PROSPECT_DECISION_LABELS,
  QUALIFICATION_LABELS,
  QualificationKey,
  type BusinessEventType,
  type DecisionFactor,
  type DemandClass,
  type EliminatoryHit,
  type EliminatoryRule,
  type OutsideCapabilityRoute,
  type ProblemHypothesis,
  type ProspectDecision,
  type QualificationDimension,
  type QualitativeLevel,
  type StrategicWarning,
  type ThesisDimensionKey,
  type ThesisRecommendation,
} from '@prospector/contracts';
import { fold } from '../commercial/text';
import { basisAtLeast, knownRefs, type StandingIndex } from './basis';

/**
 * Qualificação (Partes 9, 11 e 17): oito dimensões qualitativas, critérios eliminatórios
 * configuráveis (absolutos ou que só reduzem a prioridade) e a decisão de continuidade. As regras
 * só rebaixam a decisão do modelo, nunca a elevam; dizer "monitorar" ou "não prospectar" é um
 * resultado correto (Cenários 4 e 12).
 */

// -----------------------------------------------------------------------------
// Demanda (Parte 11)
// -----------------------------------------------------------------------------

export interface DemandEvent {
  type: BusinessEventType;
  /** Data parcial (AAAA, AAAA-MM ou AAAA-MM-DD) ou null. */
  date: string | null;
  /** A fonte foi aberta e conferida. */
  verified: boolean;
}

/** Procura declarada vale como atual por até 120 dias; sinais indiretos, por um ano. */
export const EXPLICIT_DEMAND_DAYS = 120;
export const INDIRECT_SIGNAL_DAYS = 365;

/** Acontecimentos que sugerem que uma capacidade pode ficar relevante (nunca intenção de contratar). */
const SIGNAL_TYPES: readonly BusinessEventType[] = [
  'funding',
  'acquisition',
  'merger',
  'expansion',
  'new_market',
  'launch',
  'partnership',
  'leadership',
  'restructuring',
  'hiring',
  'brand_change',
  'move',
];

/** Dias entre uma data parcial (conta o primeiro dia do período) e hoje; null sem data válida. */
export function daysSince(partial: string | null, today: string): number | null {
  const m = /^(\d{4})(?:-(\d{2}))?(?:-(\d{2}))?/.exec(partial ?? '');
  const t = /^(\d{4})-(\d{2})-(\d{2})/.exec(today);
  if (!m || !t) return null;
  const from = Date.UTC(Number(m[1]), Number(m[2] ?? '1') - 1, Number(m[3] ?? '1'));
  const to = Date.UTC(Number(t[1]), Number(t[2]) - 1, Number(t[3]));
  return Math.floor((to - from) / 86_400_000);
}

export interface DemandReading {
  demand: DemandClass;
  /** Procura declarada atual (só para "explícita"). */
  current: boolean;
  reason: string;
}

export function demandClassOf(input: {
  events: readonly DemandEvent[];
  hasOpportunity: boolean;
  today: string;
}): DemandReading {
  const explicit = input.events.filter((e) => e.type === 'explicit_demand');
  const recentExplicit = explicit.find((e) => {
    const days = daysSince(e.date, input.today);
    return e.verified && days != null && days >= 0 && days <= EXPLICIT_DEMAND_DAYS;
  });
  if (recentExplicit) {
    return {
      demand: 'explicit',
      current: true,
      reason: 'Há procura declarada por fornecedor, com fonte conferida e recente.',
    };
  }
  if (explicit.length) {
    return {
      demand: 'indirect_signal',
      current: false,
      reason: explicit.some((e) => e.verified)
        ? 'A procura declarada é antiga ou sem data: confirmar se ainda está aberta.'
        : 'A procura declarada não teve a fonte conferida: vale como sinal, não como demanda.',
    };
  }
  // Sinal indireto só com fonte conferida (página aberta).
  const signal = input.events.find((e) => {
    if (!e.verified || !SIGNAL_TYPES.includes(e.type)) return false;
    const days = daysSince(e.date, input.today);
    return days != null && days >= 0 && days <= INDIRECT_SIGNAL_DAYS;
  });
  if (signal) {
    return {
      demand: 'indirect_signal',
      current: false,
      reason:
        signal.type === 'hiring'
          ? 'Há contratação recente: sinal de que a capacidade pode ser relevante, não intenção de contratar fornecedor.'
          : 'Há acontecimento recente que sugere que a capacidade pode ficar relevante.',
    };
  }
  if (input.hasOpportunity) {
    return {
      demand: 'inferred',
      current: false,
      reason: 'A análise viu uma oportunidade, mas não há sinal de procura ativa.',
    };
  }
  return { demand: 'unknown', current: false, reason: 'Não há dados para avaliar a intenção.' };
}

// -----------------------------------------------------------------------------
// Dimensões e fatores
// -----------------------------------------------------------------------------

/** "Sem orçamento" sem evidência não é falta de orçamento (Parte 9; Cenário 11). */
const BUDGET =
  /\b(orcamento|verba|budget|capacidade (de investimento|financeira|de pagamento)|dinheiro para|condicoes de (pagar|investir|contratar))\b/;
/** Intenção de compra sem evidência direta não é fato (Parte 9). */
const INTENT =
  /\b(quer|querem|pretende|pretendem|deseja|desejam|precisa|precisam|esta procurando|estao procurando|intencao de) (contratar|comprar|investir|um fornecedor|uma agencia|compra)/;

export interface FactorReview {
  positives: DecisionFactor[];
  negatives: DecisionFactor[];
  unknowns: DecisionFactor[];
  warnings: StrategicWarning[];
}

export function reviewFactors(
  input: { positives: DecisionFactor[]; negatives: DecisionFactor[]; unknowns: DecisionFactor[] },
  index: StandingIndex,
): FactorReview {
  const warnings: StrategicWarning[] = [];
  const clean = (f: DecisionFactor): DecisionFactor => ({
    ...f,
    evidence: knownRefs(f.evidence, index),
  });
  const unknowns = input.unknowns.map(clean);
  const negatives: DecisionFactor[] = [];
  for (const f of input.negatives.map(clean)) {
    if (BUDGET.test(fold(f.text)) && f.evidence.length === 0) {
      unknowns.push({
        text: 'Orçamento desconhecido (sem dado, não é falta de orçamento).',
        evidence: [],
      });
      warnings.push({
        code: 'orcamento-sem-dado',
        message:
          'Um fator negativo sobre orçamento não tinha evidência e foi para "desconhecidos".',
      });
    } else negatives.push(f);
  }
  const positives: DecisionFactor[] = [];
  for (const f of input.positives.map(clean)) {
    if (INTENT.test(fold(f.text)) && f.evidence.length === 0) {
      unknowns.push({ text: `Intenção não confirmada: ${f.text}`.slice(0, 300), evidence: [] });
      warnings.push({
        code: 'intencao-sem-evidencia',
        message: 'Uma intenção de compra sem evidência direta foi para "desconhecidos".',
      });
    } else positives.push(f);
  }
  const dedupe = (list: DecisionFactor[]) => {
    const seen = new Set<string>();
    return list.filter((f) => {
      const key = fold(f.text);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  };
  return {
    positives: dedupe(positives).slice(0, 8),
    negatives: dedupe(negatives).slice(0, 8),
    unknowns: dedupe(unknowns).slice(0, 8),
    warnings,
  };
}

/** As oito dimensões, uma vez cada, na ordem A–H; orçamento sem evidência fica "indeterminado". */
export function reviewDimensions(
  input: readonly QualificationDimension[],
  index: StandingIndex,
): { dimensions: QualificationDimension[]; warnings: StrategicWarning[] } {
  const warnings: StrategicWarning[] = [];
  const dimensions = QualificationKey.options.map((key) => {
    const found = input.find((d) => d.key === key);
    if (!found)
      return {
        key,
        level: 'unknown' as const,
        reason: 'Sem avaliação nesta análise.',
        evidence: [],
      };
    const evidence = knownRefs(found.evidence, index);
    if (
      key !== 'effort' &&
      found.level === 'low' &&
      evidence.length === 0 &&
      BUDGET.test(fold(found.reason))
    ) {
      warnings.push({
        code: 'orcamento-sem-dado',
        message: `${QUALIFICATION_LABELS[key]}: nível baixo por orçamento sem evidência virou "indeterminado".`,
      });
      return {
        key,
        level: 'unknown' as const,
        reason: 'Orçamento desconhecido: não há dado, o que não indica falta de orçamento.',
        evidence,
      };
    }
    // Nível alto pede evidência citada; sem ela, fica médio (o esforço é o inverso e não entra).
    if (key !== 'effort' && found.level === 'high' && evidence.length === 0) {
      warnings.push({
        code: 'dimensao-sem-evidencia',
        message: `${QUALIFICATION_LABELS[key]}: nível alto sem evidência citada ficou médio.`,
      });
      return { ...found, level: 'medium' as const, evidence };
    }
    return { ...found, evidence };
  });
  return { dimensions, warnings };
}

function level(
  dimensions: readonly QualificationDimension[],
  key: QualificationKey,
): QualitativeLevel {
  return dimensions.find((d) => d.key === key)?.level ?? 'unknown';
}

// -----------------------------------------------------------------------------
// Critérios eliminatórios e decisão
// -----------------------------------------------------------------------------

export interface EliminatoryPolicyEntry {
  severity: 'absolute' | 'reducing';
  /** Para os que só reduzem: a decisão mais alta permitida. */
  cap: ProspectDecision;
}
export type EliminatoryPolicy = Record<EliminatoryRule, EliminatoryPolicyEntry>;

/** Política padrão (Parte 9.1); o app pode passar outra. */
export const DEFAULT_ELIMINATORY_POLICY: EliminatoryPolicy = {
  opt_out: { severity: 'absolute', cap: 'do_not_prospect' },
  legal_restriction: { severity: 'absolute', cap: 'do_not_prospect' },
  outside_markets: { severity: 'absolute', cap: 'do_not_prospect' },
  duplicate_opportunity: { severity: 'absolute', cap: 'do_not_prospect' },
  wrong_identity: { severity: 'absolute', cap: 'do_not_prospect' },
  no_justification: { severity: 'absolute', cap: 'do_not_prospect' },
  no_compatible_offer: { severity: 'reducing', cap: 'low_priority' },
  disproportionate_cost: { severity: 'reducing', cap: 'monitor' },
  insufficient_information: { severity: 'reducing', cap: 'investigate_more' },
};

export const DECISION_RANK: Record<ProspectDecision, number> = {
  prospect_now: 4,
  investigate_more: 3,
  monitor: 2,
  low_priority: 1,
  do_not_prospect: 0,
};

function lower(a: ProspectDecision, b: ProspectDecision): ProspectDecision {
  return DECISION_RANK[a] <= DECISION_RANK[b] ? a : b;
}

/** Hipótese com evidência e desfecho de oportunidade (relevante, condicionada ou alternativa melhor). */
export function evidencedOpportunity(h: ProblemHypothesis | null): boolean {
  return (
    !!h &&
    h.status !== 'refuted' &&
    (h.outcome === 'relevant' ||
      h.outcome === 'conditional' ||
      h.outcome === 'better_alternative') &&
    basisAtLeast(h.basis, 'inferred')
  );
}

/** Oportunidade cujas alternativas de projeto estão todas fora do catálogo (Cenário 7). */
export function outsideCapabilityOf(h: ProblemHypothesis | null): OutsideCapabilityRoute | null {
  if (!h || h.status === 'refuted' || h.outcome === 'no_opportunity') return null;
  const projects = h.alternatives.filter((a) => !a.noAction);
  if (!projects.length || projects.some((a) => a.catalogId)) return null;
  if (evidencedOpportunity(h) && (h.impact === 'high' || h.impact === 'medium')) return 'partner';
  if (h.outcome === 'validate') return 'investigate';
  return 'discard';
}

export interface DecisionInput {
  proposed: ProspectDecision;
  proposedReason: string;
  dimensions: readonly QualificationDimension[];
  hits: readonly EliminatoryHit[];
  principal: ProblemHypothesis | null;
  demand: DemandClass;
  demandCurrent: boolean;
  /** Evidências de fato com página aberta nesta análise. */
  confirmedFacts: number;
  policy?: EliminatoryPolicy;
}

export interface DecisionResult {
  decision: ProspectDecision;
  reason: string;
  warnings: StrategicWarning[];
}

export function decideProspect(input: DecisionInput): DecisionResult {
  const policy = input.policy ?? DEFAULT_ELIMINATORY_POLICY;
  const warnings: StrategicWarning[] = [];
  const absolute = input.hits.filter((h) => policy[h.rule].severity === 'absolute');
  if (absolute.length) {
    const labels = [...new Set(absolute.map((h) => ELIMINATORY_RULE_LABELS[h.rule]))];
    return {
      decision: 'do_not_prospect',
      reason: `Não prospectar: ${labels.join('; ')}.`.slice(0, 600),
      warnings,
    };
  }

  let decision = input.proposed;
  const notes: string[] = [];
  const explicitNow = input.demand === 'explicit' && input.demandCurrent;

  if (decision === 'prospect_now') {
    const failed: string[] = [];
    if (!evidencedOpportunity(input.principal) && !explicitNow)
      failed.push('não há hipótese sustentada por evidência nem procura declarada');
    if (level(input.dimensions, 'fit') === 'low')
      failed.push('a adequação ao perfil atendido é baixa');
    const capacity = level(input.dimensions, 'solution_capacity');
    if (capacity === 'low' || capacity === 'unknown')
      failed.push('a capacidade de solução não está mostrada');
    if (level(input.dimensions, 'accessibility') === 'low')
      failed.push('não há caminho de contato legítimo');
    const confidence = level(input.dimensions, 'confidence');
    if ((confidence === 'low' || confidence === 'unknown') && !explicitNow)
      failed.push('a confiança nas evidências é baixa');
    if (input.confirmedFacts < 1) failed.push('nenhum fato foi conferido em página aberta');

    if (failed.length) {
      const relevance = level(input.dimensions, 'relevance');
      const fit = level(input.dimensions, 'fit');
      decision =
        input.principal && input.principal.outcome !== 'no_opportunity'
          ? 'investigate_more'
          : relevance === 'high' || relevance === 'medium'
            ? 'investigate_more'
            : fit === 'high' || fit === 'medium'
              ? 'monitor'
              : 'low_priority';
      notes.push(`não dá para prospectar agora: ${failed.join('; ')}`);
    } else if (level(input.dimensions, 'timing') === 'low' && !explicitNow) {
      decision = 'monitor';
      notes.push('há aderência, mas o momento não justifica o contato');
    }
  }

  for (const hit of input.hits) {
    const capped = lower(decision, policy[hit.rule].cap);
    if (capped !== decision) {
      notes.push(ELIMINATORY_RULE_LABELS[hit.rule].toLowerCase());
      decision = capped;
    }
  }

  if (decision !== input.proposed) {
    warnings.push({
      code: 'decisao-ajustada',
      message:
        `Decisão ajustada de "${PROSPECT_DECISION_LABELS[input.proposed]}" para "${PROSPECT_DECISION_LABELS[decision]}": ${notes.join('; ')}.`.slice(
          0,
          400,
        ),
    });
  }
  const reason =
    decision === input.proposed
      ? input.proposedReason
      : `${PROSPECT_DECISION_LABELS[decision]}: ${notes.join('; ')}.`;
  return { decision, reason: reason.slice(0, 600), warnings };
}

// -----------------------------------------------------------------------------
// Compatibilidade com a tese de seis dimensões (análises v1, Conversas, Monitoramento)
// -----------------------------------------------------------------------------

export function legacyRecommendation(decision: ProspectDecision): ThesisRecommendation {
  if (decision === 'prospect_now') return 'approach';
  if (decision === 'investigate_more') return 'deepen_research';
  return 'deprioritize';
}

const LEVEL_RANK: Record<QualitativeLevel, number> = { unknown: -1, low: 0, medium: 1, high: 2 };

/** As oito dimensões resumidas nas seis da tese antiga (o Monitoramento e as Conversas leem estas). */
export function legacyDimensions(
  dimensions: readonly QualificationDimension[],
): Record<ThesisDimensionKey, { level: QualitativeLevel; reason: string }> {
  const get = (key: QualificationKey) =>
    dimensions.find((d) => d.key === key) ?? {
      level: 'unknown' as const,
      reason: 'Sem avaliação.',
    };
  const fit = get('fit');
  const capacity = get('solution_capacity');
  const commercial =
    LEVEL_RANK[capacity.level] >= 0 && LEVEL_RANK[capacity.level] < LEVEL_RANK[fit.level]
      ? capacity
      : fit;
  const pick = (d: { level: QualitativeLevel; reason: string }) => ({
    level: d.level,
    reason: d.reason,
  });
  return {
    strategic_potential: pick(get('relevance')),
    evidence_quality: pick(get('confidence')),
    commercial_fit: pick(commercial),
    timing: pick(get('timing')),
    accessibility: pick(get('accessibility')),
    execution_viability: pick(get('viability')),
  };
}
