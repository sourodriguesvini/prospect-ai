import { CatalogEntry, OfferContent } from '@prospector/contracts';
import { describe, expect, it } from 'vitest';
import { COMMERCIAL_PROFILES } from '../../src/commercial/profiles';
import { offerCatalogId, strategicCatalog, type CatalogOffer } from '../../src/strategic/catalog';

// Ofertas sintéticas (Parte 8): nomes marcados, ids de exemplo.
const content = (name: string): OfferContent =>
  OfferContent.parse({
    name,
    description: '',
    problems: ['Pedido só pelo WhatsApp', 'Pedido só pelo WhatsApp'],
    needSignals: [],
    disqualifiers: ['Empresa sem estoque próprio'],
    deliverables: [],
    valueProps: ['Pedido organizado num catálogo'],
    priceMinCents: 0,
    priceMaxCents: 0,
  });
const offer = (id: string, extra: Partial<CatalogOffer> = {}): CatalogOffer => ({
  id,
  status: 'active',
  isDemo: false,
  current: { content: content(`Catálogo digital (sintético) ${id.slice(0, 4)}`) },
  ...extra,
});

const ACTIVE = '0b9b6f7e-1c2d-4e5f-8a9b-0c1d2e3f4a5b';
const DEMO = '1b9b6f7e-1c2d-4e5f-8a9b-0c1d2e3f4a5b';
const ARCHIVED = '2b9b6f7e-1c2d-4e5f-8a9b-0c1d2e3f4a5b';
const DRAFT = '3b9b6f7e-1c2d-4e5f-8a9b-0c1d2e3f4a5b';

describe('strategicCatalog', () => {
  const profile = COMMERCIAL_PROFILES.find((p) => p.id === 'found-studio')!;
  const catalog = strategicCatalog({
    profile,
    offers: [
      offer(ACTIVE),
      offer(DEMO, { isDemo: true }),
      offer(ARCHIVED, { status: 'archived' }),
      offer(DRAFT, { current: null }),
    ],
  });

  it('cada entrada cabe no contrato', () => {
    for (const entry of catalog) expect(CatalogEntry.safeParse(entry).success).toBe(true);
  });

  it('traz todas as soluções do perfil, com os problemas que resolvem', () => {
    const fromProfile = catalog.filter((e) => e.source === 'profile');
    expect(fromProfile.map((e) => e.id)).toEqual(profile.solutions.map((s) => s.id));
    for (const entry of fromProfile) expect(entry.problems.length).toBeGreaterThan(0);
  });

  it('o que conferir antes vem dos problemas do perfil', () => {
    const product = catalog.find((e) => e.id === 'estruturacao-produto-digital')!;
    expect(product.prerequisites.length).toBeGreaterThan(0);
  });

  it('só oferta ativa, com versão e que não é demonstração entra no catálogo', () => {
    const fromOffers = catalog.filter((e) => e.source === 'offer');
    expect(fromOffers.map((e) => e.id)).toEqual([offerCatalogId(ACTIVE)]);
    const entry = fromOffers[0]!;
    expect(entry.problems).toEqual(['Pedido só pelo WhatsApp']);
    expect(entry.outcomes).toEqual(['Pedido organizado num catálogo']);
    expect(entry.notRecommendedWhen).toEqual(['Empresa sem estoque próprio']);
  });

  it('o id de catálogo da oferta é estável e cabe no formato de slug', () => {
    expect(offerCatalogId(ACTIVE.toUpperCase())).toBe(offerCatalogId(ACTIVE));
    expect(offerCatalogId(ACTIVE)).toMatch(/^[a-z0-9]+(?:[-_][a-z0-9]+)*$/);
    expect(offerCatalogId(ACTIVE).length).toBeLessThanOrEqual(60);
  });
});
