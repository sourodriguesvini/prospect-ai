import type {
  MarketReach,
  OfferingKind,
  SalesPresence,
  SpecialistLens,
} from '@prospector/contracts';

/**
 * Orquestração dos especialistas (Parte 10): lentes do método, escolhidas pelo tipo de operação,
 * não processos separados. Varejo físico regional prioriza geografia, operação, distribuição e
 * expansão digital; e-commerce nacional prioriza concorrência digital, experiência de compra,
 * mercado, marca e economia; serviço local prioriza mercado de atendimento, posicionamento e
 * jornada de contato.
 */
export function expectedLenses(input: {
  presence: SalesPresence;
  reach: MarketReach;
  offerings: readonly OfferingKind[];
}): SpecialistLens[] {
  const lenses = new Set<SpecialistLens>([
    'business_intelligence',
    'opportunity_strategy',
    'evidence_review',
  ]);
  const small = input.reach === 'local' || input.reach === 'regional' || input.reach === 'state';
  const wide = input.reach === 'national' || input.reach === 'international';
  const servicesOnly = input.offerings.length > 0 && input.offerings.every((o) => o === 'services');

  if (servicesOnly && small) {
    for (const lens of ['market_research', 'brand_strategy', 'sales_intelligence'] as const)
      lenses.add(lens);
  } else if (input.presence === 'digital' || wide) {
    for (const lens of [
      'competitive_intelligence',
      'digital_commerce',
      'market_research',
      'brand_strategy',
      'business_economics',
    ] as const)
      lenses.add(lens);
  } else if (input.presence === 'physical' || input.presence === 'hybrid' || small) {
    for (const lens of [
      'geographic_market',
      'competitive_intelligence',
      'digital_commerce',
      'business_economics',
    ] as const)
      lenses.add(lens);
  } else {
    lenses.add('market_research');
  }
  return [...lenses];
}
