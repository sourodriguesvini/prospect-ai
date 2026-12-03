import {
  DIGITAL_SALES_CHANNELS,
  MARKET_REACH_LABELS,
  PHYSICAL_CHANNELS,
  SALES_PRESENCE_LABELS,
  type BusinessChannel,
  type Competitor,
  type DiscardedCompetitor,
  type GeoDimension,
  type GeoDimensionKey,
  type GeoProfile,
  type OverlapAxis,
  type SalesPresence,
  type StrategicWarning,
} from '@prospector/contracts';
import { fold } from '../commercial/text';
import { basisAtLeast } from './basis';

/**
 * Inteligência geográfica e competitiva (Parte 4). A sede não decide o mercado: o alcance sai dos
 * canais de venda e da cobertura conferida, e um concorrente só conta se disputa os mesmos
 * compradores (público ou produto em comum), não por estar perto da sede (Cenário 8).
 */

export interface GeographyReview {
  geography: GeoProfile;
  warnings: StrategicWarning[];
  toConfirm: string[];
}

/** Presença de venda pelos canais de venda com base ao menos declarada; null quando não há canal assim. */
export function presenceFromChannels(channels: readonly BusinessChannel[]): SalesPresence | null {
  const sales = channels.filter((c) => c.role === 'sales' && basisAtLeast(c.basis, 'declared'));
  const physical = sales.some((c) => PHYSICAL_CHANNELS.includes(c.kind));
  const digital = sales.some((c) => DIGITAL_SALES_CHANNELS.includes(c.kind));
  if (physical && digital) return 'hybrid';
  if (digital) return 'digital';
  if (physical) return 'physical';
  return null;
}

function dimension(geo: GeoProfile, key: GeoDimensionKey): GeoDimension | undefined {
  return geo.dimensions.find((d) => d.key === key);
}

/**
 * Raio de entrega a partir do qual uma operação só física pode ser nacional. Abaixo dele, loja
 * física que entrega até X km tem alcance regional, mesmo que o raio cruze divisas (Parte 4,
 * exemplo de Jaboticabal com cerca de 500 km).
 */
export const NATIONAL_RADIUS_KM = 2000;

/**
 * Raio com base ao menos declarada. O tipo (rodoviário, declarado…) decide quais municípios são
 * atendidos, não a ordem de grandeza: qualquer um serve para limitar o alcance.
 */
function confirmedRadius(geo: GeoProfile): number | null {
  const r = geo.deliveryRadius;
  return r && basisAtLeast(r.basis, 'declared') ? r.km : null;
}

/** Cobertura além da região (nacional ou internacional) só com cobertura de entrega ou de venda digital ao menos declarada. */
function wideReachSupported(geo: GeoProfile): boolean {
  return (['delivery_coverage', 'digital_sales_coverage', 'served_region'] as const).some((key) => {
    const d = dimension(geo, key);
    return d?.value != null && basisAtLeast(d.basis, 'declared');
  });
}

export function reviewGeography(
  geo: GeoProfile,
  channels: readonly BusinessChannel[],
): GeographyReview {
  const warnings: StrategicWarning[] = [];
  const toConfirm: string[] = [];

  // Uma linha por dimensão; sem valor, a base é "desconhecido".
  const seen = new Set<GeoDimensionKey>();
  const dimensions: GeoDimension[] = [];
  for (const d of geo.dimensions) {
    if (seen.has(d.key)) continue;
    seen.add(d.key);
    dimensions.push(d.value == null ? { ...d, basis: 'unknown', evidence: [] } : d);
  }
  let result: GeoProfile = { ...geo, dimensions };

  const derived = presenceFromChannels(channels);
  if (derived && derived !== result.presence) {
    warnings.push({
      code: 'presenca-pelos-canais',
      message: `A análise dizia "${SALES_PRESENCE_LABELS[result.presence].toLowerCase()}", mas os canais de venda conferidos indicam "${SALES_PRESENCE_LABELS[derived].toLowerCase()}". Vale o que os canais mostram.`,
    });
    result = { ...result, presence: derived };
  }

  const radius = confirmedRadius(result);
  const wide = result.reach === 'national' || result.reach === 'international';
  if (
    wide &&
    radius != null &&
    radius < NATIONAL_RADIUS_KM &&
    result.presence !== 'digital' &&
    result.presence !== 'hybrid'
  ) {
    warnings.push({
      code: 'alcance-pelo-raio',
      message: `Venda sem canal digital conferido e entrega até ${radius} km não é alcance ${MARKET_REACH_LABELS[result.reach].toLowerCase()}; ficou como regional.`,
    });
    result = { ...result, reach: 'regional' };
  } else if (wide && !wideReachSupported(result)) {
    warnings.push({
      code: 'alcance-sem-cobertura',
      message:
        'O alcance nacional não tem cobertura de entrega nem de venda digital conferida; ficou como "não confirmado".',
    });
    toConfirm.push(
      'Confirmar a cobertura real de entrega e de venda digital antes de tratar o mercado como nacional.',
    );
    result = { ...result, reach: 'unknown' };
  }

  const declared = result.deliveryRadius;
  if (declared && (declared.kind === 'unknown' || declared.kind === 'user_estimate')) {
    toConfirm.push(
      `Confirmar se os ${declared.km} km são distância rodoviária, raio declarado, regiões atendidas ou frete disponível; o raio não prova que todos os municípios dentro dele são atendidos.`,
    );
  }

  return { geography: result, warnings, toConfirm };
}

// -----------------------------------------------------------------------------
// Concorrência
// -----------------------------------------------------------------------------

/** Sobreposição que mostra disputa pelos mesmos compradores. */
const BUYER_AXES: readonly OverlapAxis[] = ['audience', 'products', 'substitutability'];

export interface CompetitorReview {
  competitors: Competitor[];
  discarded: DiscardedCompetitor[];
  warnings: StrategicWarning[];
  toConfirm: string[];
}

/** Cidade da sede ("São Paulo, SP" → "sao paulo"), para reconhecer concorrentes só "perto da sede". */
export function cityKey(value: string | null | undefined): string | null {
  if (!value) return null;
  const city = fold(value)
    .split(/\s*[,/(]\s*|\s+[-–]\s+|\s+[a-z]{2}\s*$/)[0]
    ?.trim();
  return city && city.length >= 3 ? city : null;
}

function sameCity(location: string | null, hqCity: string | null): boolean {
  if (!location || !hqCity) return false;
  return fold(location).includes(hqCity);
}

export function reviewCompetitors(
  input: readonly Competitor[],
  geo: GeoProfile,
  hqCity: string | null,
): CompetitorReview {
  const warnings: StrategicWarning[] = [];
  const toConfirm: string[] = [];
  const discarded: DiscardedCompetitor[] = [];
  const competitors: Competitor[] = [];
  const names = new Set<string>();

  for (const raw of input) {
    const key = fold(raw.name).replace(/\s+/g, ' ').trim();
    if (names.has(key)) continue;
    names.add(key);
    let c: Competitor = raw.category === 'future' ? { ...raw, scenario: 'expansion' } : raw;
    if (c.category === 'reference') {
      competitors.push(c);
      continue;
    }
    const buyerOverlap = c.overlap.some((axis) => BUYER_AXES.includes(axis));
    if (!buyerOverlap) {
      discarded.push({
        name: c.name,
        reason:
          c.overlap.includes('regions') || sameCity(c.location, hqCity)
            ? 'Está na mesma região, mas não há público nem produto em comum mostrado: não disputa os mesmos compradores.'
            : 'Não há público nem produto em comum mostrado: não disputa os mesmos compradores.',
      });
      continue;
    }
    if (
      c.category === 'direct' &&
      !(
        c.overlap.includes('audience') &&
        (c.overlap.includes('products') || c.overlap.includes('substitutability'))
      )
    ) {
      warnings.push({
        code: 'direto-sem-sobreposicao',
        message: `${c.name} foi tratado como concorrente indireto: falta mostrar público e oferta equivalentes ao mesmo tempo.`,
      });
      c = { ...c, category: 'indirect' };
    }
    competitors.push(c);
  }

  if (discarded.length) {
    warnings.push({
      code: 'concorrentes-revistos',
      message: `${discarded.length} empresa(s) saíram da concorrência por não disputarem os mesmos compradores.`,
    });
  }

  const current = competitors.filter((c) => c.scenario === 'current' && c.category !== 'reference');
  const wide =
    geo.reach === 'national' || geo.reach === 'international' || geo.presence === 'digital';
  if (wide) {
    if (current.length < 2) {
      warnings.push({
        code: 'concorrencia-escassa',
        message: `${current.length === 0 ? 'Nenhum concorrente atual' : 'Só 1 concorrente atual'} com fonte para uma empresa que vende além da sede: a análise de concorrência está incompleta.`,
      });
    }
    if (current.length > 0 && current.every((c) => sameCity(c.location, hqCity))) {
      warnings.push({
        code: 'concorrencia-so-na-sede',
        message:
          'Todos os concorrentes atuais estão na cidade da sede, mas a empresa vende além dela.',
      });
      toConfirm.push(
        'Investigar concorrentes de outros estados que disputam os mesmos compradores pela internet.',
      );
    }
    if (!current.some((c) => c.category === 'digital')) {
      toConfirm.push(
        'Investigar concorrentes digitais e marketplaces que vendem as mesmas categorias.',
      );
    }
  } else if (geo.presence === 'physical' || geo.presence === 'hybrid') {
    if (current.length === 0) {
      warnings.push({
        code: 'concorrencia-escassa',
        message: 'Nenhum concorrente atual com fonte: a análise de concorrência está incompleta.',
      });
    }
    if (!current.some((c) => c.category === 'regional' || c.category === 'direct')) {
      toConfirm.push('Mapear os concorrentes regionais que atendem os mesmos compradores.');
    }
    if (!current.some((c) => c.category === 'digital')) {
      toConfirm.push(
        'Investigar concorrentes digitais que já entregam para os mesmos compradores da região.',
      );
    }
  }

  return { competitors, discarded, warnings, toConfirm };
}
