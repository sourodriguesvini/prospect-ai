import {
  HYPOTHESIS_OUTCOME_LABELS,
  INVESTMENT_GROWTH_KINDS,
  type CatalogEntry,
  type DiagnosisFinding,
  type HypothesisChallenge,
  type HypothesisOutcome,
  type HypothesisStatus,
  type ProblemHypothesis,
  type SolutionAlternative,
  type StrategicWarning,
} from '@prospector/contracts';
import { BASIS_STRENGTH } from '@prospector/contracts';
import {
  basisAtLeast,
  effectiveBasis,
  knownRefs,
  withEffectiveBasis,
  type StandingIndex,
} from './basis';
import { reviewViability } from './viability';

/**
 * Investigação causal (Parte 7). O app confere o desfecho que o modelo propôs: sem evidência,
 * a hipótese só pede validação; canal ou expansão só é "relevante" com viabilidade sustentada
 * (Cenário 2); marca só vira oportunidade com problema de marca evidenciado (Cenário 3); uma
 * hipótese refutada fica no histórico, sem oportunidade (Cenário 9).
 */

export interface HypothesisContext {
  index: StandingIndex;
  diagnosis: readonly DiagnosisFinding[];
  catalog: readonly CatalogEntry[];
  /** Agora (ISO 8601), para o histórico. */
  now: string;
}

export interface HypothesisReview {
  hypothesis: ProblemHypothesis;
  warnings: StrategicWarning[];
}

/** Força do desfecho para escolher a hipótese principal (refutada e sem oportunidade ficam fora). */
export const OUTCOME_RANK: Record<HypothesisOutcome, number> = {
  relevant: 4,
  conditional: 3,
  better_alternative: 3,
  validate: 2,
  no_opportunity: 0,
};

/** Um degrau abaixo: relevante → condicionada → validar. */
function downgrade(outcome: HypothesisOutcome): HypothesisOutcome {
  if (outcome === 'relevant') return 'conditional';
  if (outcome === 'conditional' || outcome === 'better_alternative') return 'validate';
  return outcome;
}

function brandProblemShown(diagnosis: readonly DiagnosisFinding[]): boolean {
  return diagnosis.some(
    (f) =>
      f.area === 'brand' &&
      (f.kind === 'problem' || f.kind === 'opportunity') &&
      basisAtLeast(f.basis, 'inferred'),
  );
}

function catalogAlternatives(
  alternatives: readonly SolutionAlternative[],
  catalog: readonly CatalogEntry[],
  warnings: StrategicWarning[],
): SolutionAlternative[] {
  const ids = new Set(catalog.map((c) => c.id));
  return alternatives.map((a) => {
    if (a.catalogId && !ids.has(a.catalogId)) {
      warnings.push({
        code: 'fora-do-catalogo',
        message: `"${a.title}" citava uma solução que não está no catálogo; ficou como fora das competências cadastradas.`,
      });
      return { ...a, catalogId: null };
    }
    return a;
  });
}

export function gradeHypothesis(h: ProblemHypothesis, ctx: HypothesisContext): HypothesisReview {
  const warnings: StrategicWarning[] = [];
  const evidence = knownRefs(h.evidence, ctx.index);
  const basis = effectiveBasis(h.basis, evidence, ctx.index);
  const counterEvidence = h.counterEvidence.map((c) => withEffectiveBasis(c, ctx.index));
  const viabilityReview = reviewViability(h.viability, ctx.index);
  warnings.push(
    ...viabilityReview.warnings.map((w) => ({ ...w, message: `${h.id}: ${w.message}` })),
  );
  const viability = viabilityReview.viability;
  const alternatives = catalogAlternatives(h.alternatives, ctx.catalog, warnings);
  const history = h.history.length
    ? [...h.history]
    : [
        {
          at: ctx.now,
          by: 'analysis' as const,
          status: h.status,
          outcome: h.outcome,
          reason: 'Hipótese formulada na análise.',
        },
      ];

  let outcome = h.outcome;
  const reasons: string[] = [];
  if (h.status === 'refuted') {
    outcome = 'no_opportunity';
  } else if (
    outcome === 'relevant' ||
    outcome === 'conditional' ||
    outcome === 'better_alternative'
  ) {
    if (!basisAtLeast(basis, 'inferred')) {
      outcome = 'validate';
      reasons.push('não há evidência conferida que sustente a hipótese');
    }
    if (
      outcome !== 'validate' &&
      (h.area === 'brand' || h.growthKind === 'brand') &&
      !brandProblemShown(ctx.diagnosis)
    ) {
      outcome = 'validate';
      reasons.push('o diagnóstico não mostra problema de marca com evidência');
    }
    if (outcome !== 'validate' && h.growthKind && INVESTMENT_GROWTH_KINDS.includes(h.growthKind)) {
      if (viability.verdict === 'not_viable') {
        outcome = alternatives.some((a) => !a.noAction && a.fit !== 'low')
          ? 'better_alternative'
          : 'no_opportunity';
        reasons.push('a viabilidade conferida não sustenta o investimento');
      } else if (viability.verdict === 'undetermined') {
        outcome = 'validate';
        reasons.push('canal ou expansão sem dados de viabilidade');
      } else if (viability.verdict === 'conditional' && outcome === 'relevant') {
        outcome = 'conditional';
        reasons.push('canal ou expansão viável só sob condições a confirmar');
      }
    }
    if (outcome === 'relevant' && counterEvidence.some((c) => basisAtLeast(c.basis, 'inferred'))) {
      outcome = 'conditional';
      reasons.push('há evidência contrária a considerar');
    }
  }

  if (outcome !== h.outcome) {
    const reason = reasons.length
      ? `Desfecho ajustado de "${HYPOTHESIS_OUTCOME_LABELS[h.outcome]}" para "${HYPOTHESIS_OUTCOME_LABELS[outcome]}": ${reasons.join('; ')}.`
      : `Desfecho ajustado para "${HYPOTHESIS_OUTCOME_LABELS[outcome]}".`;
    history.push({ at: ctx.now, by: 'rules', status: h.status, outcome, reason });
    warnings.push({ code: 'hipotese-ajustada', message: `${h.id}: ${reason}` });
  }

  return {
    hypothesis: {
      ...h,
      evidence,
      basis,
      counterEvidence,
      viability,
      alternatives,
      outcome,
      history: history.slice(-20),
    },
    warnings,
  };
}

/**
 * Revisão adversarial (`revisao/v1`): sustenta, enfraquece ou refuta. Recomendação que serve mais
 * à agência do que ao prospect nunca passa como sustentada. O histórico guarda o desfecho anterior.
 */
export function challengeHypothesis(
  h: ProblemHypothesis,
  challenge: HypothesisChallenge,
  ctx: HypothesisContext,
): HypothesisReview {
  let verdict = challenge.verdict;
  const reasons = [...challenge.reasons];
  if (challenge.sellerBias && verdict === 'sustains') {
    verdict = 'weakens';
    reasons.push('A recomendação parece servir mais à agência do que ao prospect.');
  }
  // Refutar pede contraevidência com base de pelo menos "inferido"; sem ela, só enfraquece.
  if (
    verdict === 'refutes' &&
    !challenge.counterEvidence.some((c) =>
      basisAtLeast(withEffectiveBasis(c, ctx.index).basis, 'inferred'),
    )
  ) {
    verdict = 'weakens';
    reasons.push(
      'A revisão quis refutar sem contraevidência sustentada: a hipótese só enfraquece.',
    );
  }
  const status: HypothesisStatus =
    verdict === 'sustains' ? 'supported' : verdict === 'weakens' ? 'weakened' : 'refuted';
  const outcome: HypothesisOutcome =
    verdict === 'refutes'
      ? 'no_opportunity'
      : verdict === 'weakens'
        ? downgrade(h.outcome)
        : h.outcome;
  const challenged: ProblemHypothesis = {
    ...h,
    status,
    outcome,
    // As da revisão são as mais novas: ficam, e saem as mais antigas acima de 6.
    counterEvidence: [...h.counterEvidence, ...challenge.counterEvidence].slice(-6),
    history: [
      ...h.history,
      {
        at: ctx.now,
        by: 'review' as const,
        status,
        outcome,
        reason: reasons.join(' ').slice(0, 400),
      },
    ].slice(-20),
  };
  return gradeHypothesis(challenged, ctx);
}

/**
 * Hipótese principal: a de desfecho mais forte (depois impacto e base). A escolha do modelo vale
 * quando empata com a melhor. Refutadas e sem oportunidade não são principais.
 */
export function pickPrincipal(
  hypotheses: readonly ProblemHypothesis[],
  proposedId: string | null,
): ProblemHypothesis | null {
  const impactRank = { high: 3, medium: 2, low: 1, unknown: 0 } as const;
  const score = (h: ProblemHypothesis) =>
    OUTCOME_RANK[h.outcome] * 100 +
    impactRank[h.impact] * 10 +
    (h.basis === 'unknown' ? -1 : BASIS_STRENGTH[h.basis]);
  const eligible = hypotheses.filter((h) => h.status !== 'refuted' && OUTCOME_RANK[h.outcome] > 0);
  if (!eligible.length) return null;
  const best = Math.max(...eligible.map((h) => OUTCOME_RANK[h.outcome]));
  const proposed = eligible.find((h) => h.id === proposedId);
  if (proposed && OUTCOME_RANK[proposed.outcome] === best) return proposed;
  return [...eligible].sort((a, b) => score(b) - score(a))[0] ?? null;
}
