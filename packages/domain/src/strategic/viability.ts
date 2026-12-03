import type {
  StrategicWarning,
  Viability,
  ViabilityItem,
  ViabilityVariable,
  ViabilityVerdict,
} from '@prospector/contracts';
import { VIABILITY_VARIABLE_LABELS } from '@prospector/contracts';
import { basisAtLeast, withEffectiveBasis, type StandingIndex } from './basis';

/**
 * Viabilidade econômica (Parte 5.3). Valor sem fonte não existe: vira "a obter". O veredito
 * "viável" exige as variáveis que decidem um investimento conhecidas com base ao menos declarada;
 * sem elas, só cenários condicionais (ou "sem dados"). Faturamento, ROI e crescimento nunca são
 * promessa.
 */

/** Sem estas, não dá para dizer que um investimento se paga. */
export const CRITICAL_VIABILITY: readonly ViabilityVariable[] = [
  'demand',
  'investment',
  'execution_capacity',
];
/** E ao menos uma destas (a conta do negócio). */
export const ECONOMIC_VIABILITY: readonly ViabilityVariable[] = [
  'average_ticket',
  'margin',
  'operating_costs',
];

export interface ViabilityReview {
  viability: Viability;
  warnings: StrategicWarning[];
}

function known(items: readonly ViabilityItem[], variable: ViabilityVariable): boolean {
  return items.some(
    (i) => i.variable === variable && i.status === 'known' && basisAtLeast(i.basis, 'declared'),
  );
}

export function reviewViability(input: Viability, index: StandingIndex): ViabilityReview {
  const warnings: StrategicWarning[] = [];
  const seen = new Set<ViabilityVariable>();
  const items: ViabilityItem[] = [];
  for (const raw of input.items) {
    if (seen.has(raw.variable)) continue;
    seen.add(raw.variable);
    const item = withEffectiveBasis(raw, index);
    if (item.status === 'known' && (item.value == null || item.evidence.length === 0)) {
      warnings.push({
        code: 'valor-sem-fonte',
        message: `${VIABILITY_VARIABLE_LABELS[item.variable]}: valor sem fonte retirado; fica "a obter".`,
      });
      items.push({ ...item, status: 'to_obtain', value: null, basis: 'unknown', evidence: [] });
      continue;
    }
    items.push(item);
  }

  const supported =
    CRITICAL_VIABILITY.every((v) => known(items, v)) &&
    ECONOMIC_VIABILITY.some((v) => known(items, v));
  let verdict: ViabilityVerdict = input.verdict;
  if (verdict === 'viable' && !supported) {
    verdict = input.scenarios.length ? 'conditional' : 'undetermined';
    warnings.push({
      code: 'viabilidade-sem-dados',
      message:
        'A viabilidade foi rebaixada: demanda, investimento, capacidade de execução e a conta do negócio ainda não estão conhecidos com fonte.',
    });
  }
  if (verdict === 'not_viable' && !items.some((i) => i.status === 'known')) {
    verdict = 'undetermined';
    warnings.push({
      code: 'inviabilidade-sem-dados',
      message: 'Não há dado conhecido que mostre inviabilidade; ficou "sem dados para avaliar".',
    });
  }
  return { viability: { ...input, items, verdict }, warnings };
}
