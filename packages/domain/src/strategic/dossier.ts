import {
  HYPOTHESIS_OUTCOME_LABELS,
  SPECIALIST_LENS_LABELS,
  type CatalogEntry,
  type EliminatoryHit,
  type ExecutiveSummary,
  type HypothesisChallenge,
  type NextActionKind,
  type ProblemHypothesis,
  type ProspectDecision,
  type QualitativeLevel,
  type StrategicDossier,
  type StrategicWarning,
} from '@prospector/contracts';
import { fold } from '../commercial/text';
import { decideApproach } from './approach';
import { basisAtLeast, standingIndex, withEffectiveBasis, type EvidenceStanding } from './basis';
import { cityKey, reviewCompetitors, reviewGeography } from './geography';
import { challengeHypothesis, gradeHypothesis, pickPrincipal } from './hypotheses';
import { expectedLenses } from './lenses';
import {
  decideProspect,
  demandClassOf,
  outsideCapabilityOf,
  reviewDimensions,
  reviewFactors,
  type DemandEvent,
  type EliminatoryPolicy,
} from './qualification';

/**
 * Conferência final do dossiê estratégico: recebe o que o modelo propôs (já no formato do
 * contrato) e devolve o dossiê com a base de cada conclusão limitada pelas evidências, concorrência
 * revista, hipóteses graduadas, decisão de continuidade e abordagem decididas pelas regras.
 */
export interface StrategicInput {
  draft: StrategicDossier;
  standings: readonly EvidenceStanding[];
  catalog: readonly CatalogEntry[];
  events: readonly DemandEvent[];
  /** Critérios que o próprio app conhece (opt-out, oportunidade ativa duplicada). */
  systemHits: readonly EliminatoryHit[];
  priorRelationship: boolean;
  companyCity: string | null;
  /** Hoje (AAAA-MM-DD, data local) e agora (ISO 8601). */
  today: string;
  now: string;
  policy?: EliminatoryPolicy;
}

const NEXT_ACTION: Record<ProspectDecision, NextActionKind> = {
  prospect_now: 'contact',
  investigate_more: 'research',
  monitor: 'monitor',
  low_priority: 'monitor',
  do_not_prospect: 'discard',
};

const LEVEL_RANK: Record<QualitativeLevel, number> = { unknown: -1, low: 0, medium: 1, high: 2 };

function mergeTexts(lists: ReadonlyArray<readonly string[]>, max: number): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const list of lists) {
    for (const item of list) {
      const text = item.trim().slice(0, 300);
      const key = fold(text);
      if (!text || seen.has(key)) continue;
      seen.add(key);
      out.push(text);
    }
  }
  return out.slice(0, max);
}

/** Um aviso por texto: a conferência pode rodar de novo sobre o próprio resultado (revisão). */
function uniqueWarnings(warnings: readonly StrategicWarning[]): StrategicWarning[] {
  const seen = new Set<string>();
  const out: StrategicWarning[] = [];
  for (const w of warnings) {
    const message = w.message.slice(0, 400);
    const key = `${w.code}|${message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ ...w, message });
  }
  return out.slice(0, 40);
}

/**
 * Teto da confiança do resumo, calculado pelo app: sem principal com base de pelo menos
 * "inferido" ou sem fato conferido em página aberta, baixa; principal só inferida, média.
 * O modelo pode declarar menos, nunca mais.
 */
function confidenceCap(principal: ProblemHypothesis | null, confirmedFacts: number) {
  if (!principal || !basisAtLeast(principal.basis, 'inferred') || confirmedFacts < 1) return 'low';
  return basisAtLeast(principal.basis, 'declared') ? 'high' : 'medium';
}

function summaryOf(
  draft: ExecutiveSummary,
  decision: ProspectDecision,
  principal: ProblemHypothesis | null,
  principalChanged: boolean,
  confirmedFacts: number,
  demandExplicit: boolean,
  approachOn: boolean,
): ExecutiveSummary {
  const cap = confidenceCap(principal, confirmedFacts);
  const confidence = LEVEL_RANK[draft.confidence] > LEVEL_RANK[cap] ? cap : draft.confidence;
  // Principal trocada pelas regras ou pela revisão: o texto do modelo falava da anterior.
  const fresh = principal && !principalChanged;
  return {
    ...draft,
    opportunity: fresh ? draft.opportunity : principal ? principal.problem : null,
    evidence:
      fresh || !principalChanged
        ? draft.evidence
        : principal
          ? principal.observation
          : 'Nenhuma hipótese se sustentou como principal: veja as hipóteses de problema.',
    solution: fresh ? draft.solution : null,
    confidence,
    nextAction: decision === 'prospect_now' && demandExplicit ? 'schedule' : NEXT_ACTION[decision],
    howToApproach: approachOn && !principalChanged ? draft.howToApproach : null,
  };
}

export function finalizeStrategic(input: StrategicInput): StrategicDossier {
  const { draft } = input;
  const index = standingIndex(input.standings);
  const warnings: StrategicWarning[] = [...draft.warnings];

  // Parte 3 — modelo de negócio: cada conclusão com a base que as evidências permitem.
  const b = draft.business;
  const business = {
    ...b,
    summary: b.summary ? withEffectiveBasis(b.summary, index) : null,
    channels: b.channels.map((c) => withEffectiveBasis(c, index)),
    intermediaries: b.intermediaries.map((c) => withEffectiveBasis(c, index)),
    segments: b.segments.map((c) => withEffectiveBasis(c, index)),
    capacity: b.capacity.map((c) => withEffectiveBasis(c, index)),
    maturity: b.maturity.map((c) => withEffectiveBasis(c, index)),
    mismatch: b.mismatch ? withEffectiveBasis(b.mismatch, index) : null,
  };

  // Parte 4 — geografia e concorrência.
  const g = draft.geography;
  const geoReview = reviewGeography(
    {
      ...g,
      dimensions: g.dimensions.map((d) => withEffectiveBasis(d, index)),
      deliveryRadius: g.deliveryRadius ? withEffectiveBasis(g.deliveryRadius, index) : null,
    },
    business.channels,
  );
  warnings.push(...geoReview.warnings);
  const geography = geoReview.geography;
  const hq = geography.dimensions.find((d) => d.key === 'headquarters')?.value ?? null;
  const competitorReview = reviewCompetitors(
    draft.competitors.map((c) => withEffectiveBasis(c, index)),
    geography,
    cityKey(hq) ?? cityKey(input.companyCity),
  );
  warnings.push(...competitorReview.warnings);

  // Partes 5 e 6 — mercado e diagnóstico.
  const market = draft.market.map((m) => withEffectiveBasis(m, index));
  const diagnosis = draft.diagnosis.map((f) => withEffectiveBasis(f, index));

  // Parte 7 — hipóteses.
  const ctx = { index, diagnosis, catalog: input.catalog, now: input.now };
  const hypotheses = draft.hypotheses.map((h) => {
    const review = gradeHypothesis(h, ctx);
    warnings.push(...review.warnings);
    return review.hypothesis;
  });
  const principal = pickPrincipal(hypotheses, draft.principalId);
  const principalChanged = (principal?.id ?? null) !== (draft.principalId ?? null);
  if (draft.principalId && principal?.id !== draft.principalId) {
    warnings.push({
      code: 'principal-ajustada',
      message: principal
        ? `A hipótese principal passou a ser ${principal.id}: ${draft.principalId} ficou com desfecho mais fraco.`
        : `Nenhuma hipótese se sustenta como principal (${draft.principalId} não resistiu à conferência).`,
    });
  }

  // Partes 9, 11 e 17 — demanda, qualificação e decisão.
  const q = draft.qualification;
  const demand = demandClassOf({
    events: input.events,
    hasOpportunity: principal != null,
    today: input.today,
  });
  if (q.demand !== demand.demand) {
    warnings.push({
      code: 'demanda-ajustada',
      message: `A demanda foi classificada pelos acontecimentos conferidos: ${demand.reason.charAt(0).toLowerCase()}${demand.reason.slice(1)}`,
    });
  }
  const outsideRoute = outsideCapabilityOf(principal);
  // Um critério por regra: o do app primeiro (opt-out e duplicidade valem mais que a leitura do modelo).
  const hits: EliminatoryHit[] = [];
  for (const hit of [...input.systemHits, ...q.eliminatory]) {
    if (!hits.some((h) => h.rule === hit.rule)) hits.push(hit);
  }
  if (outsideRoute && !hits.some((h) => h.rule === 'no_compatible_offer')) {
    hits.push({
      rule: 'no_compatible_offer',
      detail: 'A oportunidade principal pede competências que não estão no catálogo.',
      source: 'analysis',
    });
  }
  const dims = reviewDimensions(q.dimensions, index);
  warnings.push(...dims.warnings);
  const factors = reviewFactors(q, index);
  warnings.push(...factors.warnings);
  const confirmedFacts = input.standings.filter((s) => s.kind === 'fact' && s.opened).length;
  const decided = decideProspect({
    proposed: q.decision,
    proposedReason: q.reason,
    dimensions: dims.dimensions,
    hits,
    principal,
    demand: demand.demand,
    demandCurrent: demand.current,
    confirmedFacts,
    policy: input.policy,
  });
  warnings.push(...decided.warnings);

  const outsideCapability = outsideRoute
    ? {
        route: q.outsideCapability?.route ?? outsideRoute,
        reason:
          q.outsideCapability?.reason ??
          'Oportunidade identificada, mas não atendida diretamente pelas competências cadastradas.',
      }
    : null;

  // Parte 12 — abordagem.
  const confirmedFindings = diagnosis.filter((f) => basisAtLeast(f.basis, 'declared')).length;
  const approachReview = decideApproach({
    proposed: draft.approach,
    decision: decided.decision,
    demand: demand.demand,
    demandCurrent: demand.current,
    principal,
    confirmedFindings,
    priorRelationship: input.priorRelationship,
    reach: geography.reach,
  });
  warnings.push(...approachReview.warnings);
  // O argumento e o que dizer foram escritos para a principal anterior: saem.
  const approach =
    principalChanged && (approachReview.approach.argument || approachReview.approach.share.length)
      ? { ...approachReview.approach, argument: null, share: [] }
      : approachReview.approach;
  if (approach !== approachReview.approach) {
    warnings.push({
      code: 'abordagem-sem-argumento',
      message:
        'A hipótese principal mudou: o argumento e o que dizer no primeiro contato, escritos para a anterior, saíram da abordagem.',
    });
  }

  // Parte 10 — lentes: as que o modelo usou, ou as esperadas para o tipo de operação.
  const lenses = draft.lenses.length
    ? draft.lenses
    : expectedLenses({
        presence: geography.presence,
        reach: geography.reach,
        offerings: business.offerings,
      }).map((lens) => ({
        lens,
        why: `${SPECIALIST_LENS_LABELS[lens]}: escolhida pelas regras do tipo de operação.`,
      }));

  const toConfirm = mergeTexts(
    [
      draft.toConfirm,
      geoReview.toConfirm,
      competitorReview.toConfirm,
      principal ? principal.missingInfo.slice(0, 3) : [],
    ],
    20,
  );

  return {
    ...draft,
    lenses,
    summary: summaryOf(
      draft.summary,
      decided.decision,
      principal,
      principalChanged,
      confirmedFacts,
      demand.demand === 'explicit' && demand.current,
      approach.depth !== 'F',
    ),
    business,
    geography,
    competitors: competitorReview.competitors,
    discardedCompetitors: [...draft.discardedCompetitors, ...competitorReview.discarded].slice(
      0,
      24,
    ),
    market,
    diagnosis,
    hypotheses,
    principalId: principal?.id ?? null,
    qualification: {
      ...q,
      dimensions: dims.dimensions,
      eliminatory: hits.slice(0, 9),
      decision: decided.decision,
      reason: decided.reason,
      positives: factors.positives,
      negatives: factors.negatives,
      unknowns: factors.unknowns,
      demand: demand.demand,
      demandReason: demand.reason,
      outsideCapability,
    },
    approach,
    toConfirm,
    warnings: uniqueWarnings(warnings),
  };
}

export interface ReviewInput extends Omit<StrategicInput, 'draft'> {
  /** Dossiê já conferido (saída de finalizeStrategic). */
  dossier: StrategicDossier;
  challenges: readonly HypothesisChallenge[];
}

/**
 * Revisão adversarial (Parte 7, passo 10): aplica o veredito do revisor a cada hipótese e refaz a
 * conclusão (principal, decisão, abordagem e resumo) pelas mesmas regras. A revisão só enfraquece:
 * a decisão de partida é a já conferida e as regras nunca sobem uma decisão.
 */
export function reviewStrategic(input: ReviewInput): StrategicDossier {
  const { dossier, challenges, ...rest } = input;
  const index = standingIndex(input.standings);
  const ctx = { index, diagnosis: dossier.diagnosis, catalog: input.catalog, now: input.now };
  // Os avisos da revisão vêm antes dos antigos: são a informação mais nova e não podem ser cortados.
  const warnings: StrategicWarning[] = [];
  const byId = new Map(challenges.map((c) => [c.hypothesisId, c]));
  for (const id of byId.keys()) {
    if (!dossier.hypotheses.some((h) => h.id === id)) {
      warnings.push({
        code: 'revisao-sem-hipotese',
        message: `A revisão citou ${id}, que não está no dossiê; foi ignorada.`,
      });
    }
  }
  const hypotheses = dossier.hypotheses.map((h) => {
    const challenge = byId.get(h.id);
    if (!challenge) {
      warnings.push({
        code: 'revisao-sem-veredito',
        message: `${h.id}: a revisão não deu veredito para esta hipótese; ela ficou como estava.`,
      });
      return h;
    }
    const review = challengeHypothesis(h, challenge, ctx);
    warnings.push(...review.warnings);
    const after = review.hypothesis;
    if (after.outcome !== h.outcome) {
      warnings.push({
        code: 'revisao-ajustou',
        message: `${h.id}: a revisão adversarial mudou o desfecho de "${HYPOTHESIS_OUTCOME_LABELS[h.outcome]}" para "${HYPOTHESIS_OUTCOME_LABELS[after.outcome]}".`,
      });
    }
    return after;
  });
  return finalizeStrategic({
    ...rest,
    draft: { ...dossier, hypotheses, warnings: uniqueWarnings([...warnings, ...dossier.warnings]) },
  });
}
