import type { CatalogEntry, CommercialProfile, OfferContent } from '@prospector/contracts';
import { capabilityIndex } from '../commercial/profiles';

/**
 * Catálogo dinâmico (Parte 8): as soluções do perfil comercial mais as ofertas ativas da
 * Estratégia. Nada entra por suposição: o que não está aqui é "fora das competências cadastradas".
 * Ofertas de demonstração ficam de fora (não são capacidade real).
 */
export interface CatalogOffer {
  id: string;
  status: string;
  isDemo?: boolean;
  current: { content: OfferContent } | null;
}

/** Id de catálogo de uma oferta da Estratégia (o id da oferta é um UUID). */
export const offerCatalogId = (offerId: string) => `oferta-${offerId.toLowerCase()}`.slice(0, 60);

const cut = (list: readonly string[], max: number, size = 200) =>
  [...new Set(list.map((x) => x.trim()).filter(Boolean))]
    .slice(0, max)
    .map((x) => x.slice(0, size));

export function strategicCatalog(input: {
  profile: CommercialProfile;
  offers: readonly CatalogOffer[];
}): CatalogEntry[] {
  const { profile } = input;
  const problems = new Map(profile.problems.map((p) => [p.id, p]));
  const services = new Map(profile.services.map((s) => [s.id, s]));
  const capabilities = capabilityIndex(profile);

  const fromProfile: CatalogEntry[] = profile.solutions.map((solution) => {
    const caps = solution.serviceIds
      .flatMap((id) => services.get(id)?.capabilityIds ?? [])
      .map((id) => capabilities.get(id))
      .filter((c) => c != null);
    return {
      id: solution.id,
      name: solution.name.slice(0, 160),
      source: 'profile',
      problems: cut(
        solution.problemIds.map((id) => problems.get(id)?.statement ?? ''),
        20,
      ),
      outcomes: [],
      prerequisites: cut(
        solution.problemIds.flatMap((id) => problems.get(id)?.toConfirm ?? []),
        5,
      ),
      limitations: cut(
        caps
          .filter((c) => c.deliveryMode === 'unproven')
          .map((c) => `${c.name}: capacidade ainda sem case comprovado`),
        5,
      ),
      notRecommendedWhen: [],
      needsPartner: caps.some((c) => c.deliveryMode === 'partners'),
    };
  });

  const fromOffers: CatalogEntry[] = input.offers
    .filter((o) => o.status === 'active' && !o.isDemo && o.current)
    .map((o) => {
      const c = o.current!.content;
      return {
        id: offerCatalogId(o.id),
        name: c.name.slice(0, 160),
        source: 'offer',
        problems: cut(c.problems, 20),
        outcomes: cut(c.valueProps, 10),
        prerequisites: [],
        limitations: [],
        notRecommendedWhen: cut(c.disqualifiers, 10),
        needsPartner: false,
      };
    });

  return [...fromProfile, ...fromOffers];
}
