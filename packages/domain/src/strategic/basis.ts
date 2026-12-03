import { BASIS_STRENGTH, type Basis } from '@prospector/contracts';

/**
 * Como cada evidência da análise ficou depois da conferência do app (a página foi aberta? a fonte
 * é o site da própria empresa?). O tipo vem daqui, nunca do texto do modelo (Parte 19): uma
 * hipótese de uma etapa não vira fato em outra.
 */
export interface EvidenceStanding {
  /** "E1", "E2"… */
  id: string;
  /** Tipo depois da conferência (fato sem página aberta já chega como hipótese). */
  kind: 'fact' | 'inference' | 'hypothesis';
  /** A página da fonte foi aberta nesta análise. */
  opened: boolean;
  /** A fonte é o site ou canal da própria empresa (declaração, não comprovação independente). */
  ownSource: boolean;
}

export type StandingIndex = ReadonlyMap<string, EvidenceStanding>;

export function standingIndex(standings: readonly EvidenceStanding[]): StandingIndex {
  return new Map(standings.map((s) => [s.id, s]));
}

/** Só as referências que existem na lista de evidências da análise, sem repetição. */
export function knownRefs(refs: readonly string[], index: StandingIndex): string[] {
  return [...new Set(refs)].filter((ref) => index.has(ref));
}

function ceilingOf(standing: EvidenceStanding): Exclude<Basis, 'unknown'> {
  if (standing.kind === 'fact' && standing.opened)
    return standing.ownSource ? 'declared' : 'confirmed';
  if (standing.kind === 'inference') return 'inferred';
  return 'hypothetical';
}

/** A base mais forte que as evidências citadas permitem; sem evidência, só hipótese. */
export function basisCeiling(
  refs: readonly string[],
  index: StandingIndex,
): Exclude<Basis, 'unknown'> {
  let best: Exclude<Basis, 'unknown'> = 'hypothetical';
  for (const ref of knownRefs(refs, index)) {
    const ceiling = ceilingOf(index.get(ref)!);
    if (BASIS_STRENGTH[ceiling] > BASIS_STRENGTH[best]) best = ceiling;
  }
  return best;
}

/**
 * Base efetiva de uma conclusão: a que o modelo declarou, limitada pelo que as evidências
 * sustentam. "Desconhecido" continua desconhecido (não há o que rebaixar).
 */
export function effectiveBasis(
  claimed: Basis,
  refs: readonly string[],
  index: StandingIndex,
): Basis {
  if (claimed === 'unknown') return 'unknown';
  const ceiling = basisCeiling(refs, index);
  return BASIS_STRENGTH[claimed] <= BASIS_STRENGTH[ceiling] ? claimed : ceiling;
}

/** Aplica a base efetiva a qualquer item com `basis` e `evidence`, limpando referências inexistentes. */
export function withEffectiveBasis<T extends { basis: Basis; evidence: string[] }>(
  item: T,
  index: StandingIndex,
): T {
  const evidence = knownRefs(item.evidence, index);
  return { ...item, evidence, basis: effectiveBasis(item.basis, evidence, index) };
}

export function basisAtLeast(basis: Basis, minimum: Exclude<Basis, 'unknown'>): boolean {
  return basis !== 'unknown' && BASIS_STRENGTH[basis] >= BASIS_STRENGTH[minimum];
}
