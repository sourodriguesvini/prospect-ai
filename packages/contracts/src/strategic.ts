import { z } from 'zod';
import { QualitativeLevel } from './commercial';
import { PartialDate } from './discovery';

/**
 * Dossiê estratégico (diretriz "Evolução estratégica avançada", 2026-12-03; doc 19).
 *
 * É o formato já conferido de uma análise `analise/v2` do app novo: o modelo propõe, o app confere
 * as fontes e as regras puras de `@prospector/domain` (strategic) decidem a base de cada conclusão,
 * o desfecho das hipóteses, a decisão de continuidade e a profundidade da abordagem. O tipo de uma
 * conclusão sai da conferência das evidências, nunca do texto do modelo: uma hipótese de uma etapa
 * não vira fato em outra (Parte 19).
 */

const Text = (max: number) => z.string().trim().min(1).max(max);
const Slug = z
  .string()
  .regex(/^[a-z0-9]+(?:[-_][a-z0-9]+)*$/, { message: 'Use letras minúsculas, números e hífen.' })
  .max(60);
const IsoDateTime = z.iso.datetime({ offset: true, error: 'Data e hora inválidas (ISO 8601).' });

export const STRATEGIC_VERSION = 'strategic/v1';

/** Referência a um item da lista de evidências da própria análise ("E1", "E2"…). */
export const EvidenceRef = z.string().regex(/^E\d{1,3}$/, { message: 'Use E1, E2…' });
export type EvidenceRef = z.infer<typeof EvidenceRef>;

// -----------------------------------------------------------------------------
// Base de uma conclusão
// -----------------------------------------------------------------------------

/**
 * Parte 3.2 e 19: confirmado (fonte aberta e independente ou registro público), declarado (a
 * própria empresa diz), inferido (raciocínio sobre fatos), hipotético (sem fonte que sustente) e
 * desconhecido (não há informação). Declaração comercial da empresa não comprova desempenho.
 */
export const Basis = z.enum(['confirmed', 'declared', 'inferred', 'hypothetical', 'unknown']);
export type Basis = z.infer<typeof Basis>;
export const BASIS_LABELS: Record<Basis, string> = {
  confirmed: 'Confirmado',
  declared: 'Declarado pela empresa',
  inferred: 'Inferido',
  hypothetical: 'Hipótese',
  unknown: 'Desconhecido',
};

/** Uma afirmação curta com a base e as evidências que a sustentam. */
export const BasedText = z.object({
  text: Text(400),
  basis: Basis,
  evidence: z.array(EvidenceRef).max(8),
});
export type BasedText = z.infer<typeof BasedText>;

// -----------------------------------------------------------------------------
// Parte 3 — Modelo de negócio, capacidade comercial e maturidade
// -----------------------------------------------------------------------------

export const BusinessModel = z.enum(['b2b', 'b2c', 'b2b2c', 'd2c', 'b2g']);
export type BusinessModel = z.infer<typeof BusinessModel>;
export const BUSINESS_MODEL_LABELS: Record<BusinessModel, string> = {
  b2b: 'B2B',
  b2c: 'B2C',
  b2b2c: 'B2B2C',
  d2c: 'D2C (marca vende direto ao consumidor)',
  b2g: 'Vendas ao governo',
};

export const OfferingKind = z.enum([
  'physical_products',
  'digital_products',
  'services',
  'software',
]);
export type OfferingKind = z.infer<typeof OfferingKind>;
export const OFFERING_KIND_LABELS: Record<OfferingKind, string> = {
  physical_products: 'Produtos físicos',
  digital_products: 'Produtos digitais',
  services: 'Serviços',
  software: 'Software ou plataforma',
};

export const RevenueModel = z.enum([
  'one_time',
  'subscription',
  'recurring_contract',
  'project',
  'commission',
  'licensing',
]);
export type RevenueModel = z.infer<typeof RevenueModel>;
export const REVENUE_MODEL_LABELS: Record<RevenueModel, string> = {
  one_time: 'Venda única',
  subscription: 'Assinatura',
  recurring_contract: 'Contrato recorrente',
  project: 'Projeto',
  commission: 'Comissão ou intermediação',
  licensing: 'Licenciamento',
};

export const OperationType = z.enum([
  'retail',
  'wholesale',
  'distribution',
  'manufacturing',
  'services',
]);
export type OperationType = z.infer<typeof OperationType>;
export const OPERATION_TYPE_LABELS: Record<OperationType, string> = {
  retail: 'Varejo',
  wholesale: 'Atacado',
  distribution: 'Distribuição',
  manufacturing: 'Indústria',
  services: 'Prestação de serviços',
};

/** Para que serve o canal: trazer cliente, vender, entregar ou atender. */
export const ChannelRole = z.enum(['acquisition', 'sales', 'delivery', 'service']);
export type ChannelRole = z.infer<typeof ChannelRole>;
export const CHANNEL_ROLE_LABELS: Record<ChannelRole, string> = {
  acquisition: 'Aquisição',
  sales: 'Venda',
  delivery: 'Entrega',
  service: 'Atendimento',
};

export const ChannelKind = z.enum([
  'physical_store',
  'own_ecommerce',
  'marketplace',
  'whatsapp',
  'phone',
  'email',
  'social_media',
  'search',
  'ads',
  'referral',
  'sales_team',
  'representatives',
  'distributors',
  'resellers',
  'franchise',
  'catalog',
  'website_form',
  'events',
  'bidding',
  'own_logistics',
  'carrier',
  'pickup',
  'digital_delivery',
  'on_site',
  'other',
]);
export type ChannelKind = z.infer<typeof ChannelKind>;
export const CHANNEL_KIND_LABELS: Record<ChannelKind, string> = {
  physical_store: 'Loja física',
  own_ecommerce: 'E-commerce próprio',
  marketplace: 'Marketplace',
  whatsapp: 'WhatsApp',
  phone: 'Telefone',
  email: 'E-mail',
  social_media: 'Redes sociais',
  search: 'Busca orgânica',
  ads: 'Anúncios pagos',
  referral: 'Indicação',
  sales_team: 'Equipe de vendas',
  representatives: 'Representantes',
  distributors: 'Distribuidores',
  resellers: 'Revendedores',
  franchise: 'Franquias',
  catalog: 'Catálogo',
  website_form: 'Formulário ou orçamento no site',
  events: 'Feiras e eventos',
  bidding: 'Licitações',
  own_logistics: 'Entrega própria',
  carrier: 'Transportadora ou correios',
  pickup: 'Retirada no local',
  digital_delivery: 'Entrega digital',
  on_site: 'Atendimento presencial',
  other: 'Outro',
};

/** Canais em que a venda acontece de forma física ou de forma digital (Parte 4: alcance real). */
export const PHYSICAL_CHANNELS: readonly ChannelKind[] = ['physical_store', 'on_site', 'pickup'];
export const DIGITAL_SALES_CHANNELS: readonly ChannelKind[] = ['own_ecommerce', 'marketplace'];

export const BusinessChannel = z.object({
  role: ChannelRole,
  kind: ChannelKind,
  detail: Text(200).nullable(),
  basis: Basis,
  evidence: z.array(EvidenceRef).max(8),
});
export type BusinessChannel = z.infer<typeof BusinessChannel>;

export const PricePositioning = z.enum(['economy', 'mid', 'premium', 'luxury', 'unknown']);
export type PricePositioning = z.infer<typeof PricePositioning>;
export const PRICE_POSITIONING_LABELS: Record<PricePositioning, string> = {
  economy: 'Econômico',
  mid: 'Intermediário',
  premium: 'Premium',
  luxury: 'Luxo',
  unknown: 'Não identificado',
};

/** Parte 3.3: áreas da maturidade comercial e digital. */
export const MaturityArea = z.enum([
  'digital_presence',
  'offer_clarity',
  'purchase_experience',
  'catalog',
  'sales_process',
  'service',
  'communication',
  'positioning',
  'relationship',
  'automation',
  'digital_channels',
]);
export type MaturityArea = z.infer<typeof MaturityArea>;
export const MATURITY_AREA_LABELS: Record<MaturityArea, string> = {
  digital_presence: 'Presença digital',
  offer_clarity: 'Clareza das ofertas',
  purchase_experience: 'Experiência de compra',
  catalog: 'Organização do catálogo',
  sales_process: 'Processo de vendas',
  service: 'Atendimento',
  communication: 'Comunicação',
  positioning: 'Posicionamento',
  relationship: 'Gestão de relacionamento observável',
  automation: 'Automação identificável',
  digital_channels: 'Uso de canais digitais',
};

export const MaturityItem = z.object({
  area: MaturityArea,
  level: QualitativeLevel,
  note: Text(300),
  basis: Basis,
  evidence: z.array(EvidenceRef).max(8),
});
export type MaturityItem = z.infer<typeof MaturityItem>;

export const BusinessProfile = z.object({
  models: z.array(BusinessModel).max(5),
  offerings: z.array(OfferingKind).max(4),
  revenueModels: z.array(RevenueModel).max(6),
  operations: z.array(OperationType).max(5),
  /** Como a empresa ganha dinheiro, em uma ou duas frases. */
  summary: BasedText.nullable(),
  channels: z.array(BusinessChannel).max(24),
  intermediaries: z.array(BasedText).max(8),
  pricePositioning: PricePositioning,
  segments: z.array(BasedText).max(8),
  /** Parte 3.2: onde vende, como o cliente compra e recebe, barreiras, limites (real, declarado ou hipotético pela base). */
  capacity: z.array(BasedText).max(16),
  maturity: z.array(MaturityItem).max(11),
  /** Descompasso relevante entre operação, objetivos aparentes e experiência oferecida (Parte 3.3). */
  mismatch: BasedText.nullable(),
});
export type BusinessProfile = z.infer<typeof BusinessProfile>;

// -----------------------------------------------------------------------------
// Parte 4 — Geografia e concorrência
// -----------------------------------------------------------------------------

/** Parte 4.1: as dez dimensões geográficas, independentes entre si. */
export const GeoDimensionKey = z.enum([
  'headquarters',
  'physical_units',
  'customer_origin',
  'served_region',
  'delivery_coverage',
  'digital_sales_coverage',
  'competing_markets',
  'potential_markets',
  'logistic_limits',
  'demand_concentration',
]);
export type GeoDimensionKey = z.infer<typeof GeoDimensionKey>;
export const GEO_DIMENSION_LABELS: Record<GeoDimensionKey, string> = {
  headquarters: 'Sede',
  physical_units: 'Unidades físicas',
  customer_origin: 'Origem dos clientes',
  served_region: 'Região efetivamente atendida',
  delivery_coverage: 'Cobertura de entrega',
  digital_sales_coverage: 'Cobertura de venda digital',
  competing_markets: 'Mercados em que compete',
  potential_markets: 'Mercados em que poderia competir',
  logistic_limits: 'Limitações logísticas e comerciais',
  demand_concentration: 'Concentração da demanda por região',
};

export const GeoDimension = z.object({
  key: GeoDimensionKey,
  /** null quando não há informação: a base fica "desconhecido". */
  value: Text(400).nullable(),
  basis: Basis,
  evidence: z.array(EvidenceRef).max(8),
});
export type GeoDimension = z.infer<typeof GeoDimension>;

/** Alcance comercial efetivo (Parte 25: distinguir local, regional, nacional, digital e híbrido). */
export const MarketReach = z.enum([
  'local',
  'regional',
  'state',
  'national',
  'international',
  'unknown',
]);
export type MarketReach = z.infer<typeof MarketReach>;
export const MARKET_REACH_LABELS: Record<MarketReach, string> = {
  local: 'Local',
  regional: 'Regional',
  state: 'Estadual',
  national: 'Nacional',
  international: 'Internacional',
  unknown: 'Alcance não confirmado',
};

export const SalesPresence = z.enum(['physical', 'digital', 'hybrid', 'unknown']);
export type SalesPresence = z.infer<typeof SalesPresence>;
export const SALES_PRESENCE_LABELS: Record<SalesPresence, string> = {
  physical: 'Venda física',
  digital: 'Venda digital',
  hybrid: 'Física e digital',
  unknown: 'Canal de venda não confirmado',
};

/**
 * Parte 4.1: "entregas em até 500 km" pode ser distância rodoviária, raio declarado, lista de
 * regiões, frete disponível ou estimativa do usuário. Sem saber qual, o raio não vira área atendida.
 */
export const RadiusKind = z.enum([
  'road_distance',
  'declared_radius',
  'listed_regions',
  'freight_available',
  'user_estimate',
  'unknown',
]);
export type RadiusKind = z.infer<typeof RadiusKind>;
export const RADIUS_KIND_LABELS: Record<RadiusKind, string> = {
  road_distance: 'Distância rodoviária',
  declared_radius: 'Raio declarado pela empresa',
  listed_regions: 'Regiões listadas pela empresa',
  freight_available: 'Frete disponível na calculadora',
  user_estimate: 'Estimativa do usuário',
  unknown: 'Natureza do raio não confirmada',
};

export const DeliveryRadius = z.object({
  km: z.number().int().min(1).max(5000),
  kind: RadiusKind,
  basis: Basis,
  evidence: z.array(EvidenceRef).max(8),
});
export type DeliveryRadius = z.infer<typeof DeliveryRadius>;

export const GeoProfile = z.object({
  dimensions: z.array(GeoDimension).max(10),
  reach: MarketReach,
  presence: SalesPresence,
  deliveryRadius: DeliveryRadius.nullable(),
  /** Por que o alcance é esse (uma frase, com o que sustenta). */
  reason: Text(400).nullable(),
});
export type GeoProfile = z.infer<typeof GeoProfile>;

/** Parte 4.3: categorias que não se misturam numa lista só. */
export const CompetitorCategory = z.enum([
  'direct',
  'indirect',
  'digital',
  'regional',
  'reference',
  'future',
]);
export type CompetitorCategory = z.infer<typeof CompetitorCategory>;
export const COMPETITOR_CATEGORY_LABELS: Record<CompetitorCategory, string> = {
  direct: 'Concorrente direto',
  indirect: 'Concorrente indireto',
  digital: 'Concorrente digital',
  regional: 'Concorrente regional',
  reference: 'Referência estratégica',
  future: 'Concorrente num cenário de expansão',
};

/** Parte 4.2: em que a disputa pelos mesmos clientes se sobrepõe. */
export const OverlapAxis = z.enum([
  'products',
  'audience',
  'regions',
  'channels',
  'price',
  'delivery',
  'substitutability',
]);
export type OverlapAxis = z.infer<typeof OverlapAxis>;
export const OVERLAP_AXIS_LABELS: Record<OverlapAxis, string> = {
  products: 'produtos ou serviços',
  audience: 'público',
  regions: 'regiões atendidas',
  channels: 'canais de venda',
  price: 'faixa de preço',
  delivery: 'prazo e logística',
  substitutability: 'ofertas substituíveis',
};

/** Concorrência de hoje ou num cenário de expansão (Parte 4.5: análises A e B separadas). */
export const CompetitionScenario = z.enum(['current', 'expansion']);
export type CompetitionScenario = z.infer<typeof CompetitionScenario>;

export const Competitor = z.object({
  name: Text(160),
  website: Text(300).nullable(),
  category: CompetitorCategory,
  scenario: CompetitionScenario,
  /** Onde está ou de onde atende (cidade, estado, "online"). */
  location: Text(160).nullable(),
  overlap: z.array(OverlapAxis).max(7),
  why: Text(400),
  differentiator: Text(300).nullable(),
  basis: Basis,
  evidence: z.array(EvidenceRef).max(8),
});
export type Competitor = z.infer<typeof Competitor>;

/** Concorrente retirado pela revisão dos critérios (Cenário 8), com o motivo. */
export const DiscardedCompetitor = z.object({ name: Text(160), reason: Text(300) });
export type DiscardedCompetitor = z.infer<typeof DiscardedCompetitor>;

// -----------------------------------------------------------------------------
// Parte 5 — Mercado, viabilidade e alternativas
// -----------------------------------------------------------------------------

/** Parte 5.1: dado nacional, regional ou da própria empresa (tendência geral não vira fato do prospect). */
export const MarketScope = z.enum(['national', 'regional', 'company']);
export type MarketScope = z.infer<typeof MarketScope>;
export const MARKET_SCOPE_LABELS: Record<MarketScope, string> = {
  national: 'Dado nacional',
  regional: 'Dado regional',
  company: 'Dado da empresa',
};

export const MarketObservation = z.object({
  text: Text(400),
  scope: MarketScope,
  date: PartialDate.nullable(),
  basis: Basis,
  evidence: z.array(EvidenceRef).max(8),
});
export type MarketObservation = z.infer<typeof MarketObservation>;

/** Parte 5.3: variáveis que decidem a viabilidade de um investimento. */
export const ViabilityVariable = z.enum([
  'demand',
  'competition',
  'differentiation',
  'average_ticket',
  'margin',
  'freight',
  'returns',
  'service',
  'operating_costs',
  'intermediary_fees',
  'acquisition_cost',
  'conversion',
  'execution_capacity',
  'complexity',
  'investment',
  'risks',
  'maturation_time',
]);
export type ViabilityVariable = z.infer<typeof ViabilityVariable>;
export const VIABILITY_VARIABLE_LABELS: Record<ViabilityVariable, string> = {
  demand: 'Demanda',
  competition: 'Concorrência',
  differentiation: 'Diferenciação',
  average_ticket: 'Ticket médio',
  margin: 'Margens',
  freight: 'Frete',
  returns: 'Devoluções',
  service: 'Atendimento',
  operating_costs: 'Custos operacionais',
  intermediary_fees: 'Taxas de intermediários',
  acquisition_cost: 'Custo de aquisição de clientes',
  conversion: 'Conversão',
  execution_capacity: 'Capacidade de execução',
  complexity: 'Complexidade de implementação',
  investment: 'Investimento necessário',
  risks: 'Riscos',
  maturation_time: 'Tempo de maturação',
};

export const ViabilityItem = z.object({
  variable: ViabilityVariable,
  /** Conhecido (com fonte) ou a obter; valor sem fonte vira "a obter" na conferência. */
  status: z.enum(['known', 'to_obtain']),
  value: Text(300).nullable(),
  basis: Basis,
  evidence: z.array(EvidenceRef).max(8),
});
export type ViabilityItem = z.infer<typeof ViabilityItem>;

export const ViabilityVerdict = z.enum(['viable', 'conditional', 'not_viable', 'undetermined']);
export type ViabilityVerdict = z.infer<typeof ViabilityVerdict>;
export const VIABILITY_VERDICT_LABELS: Record<ViabilityVerdict, string> = {
  viable: 'Viável pelas evidências',
  conditional: 'Viável só sob condições a confirmar',
  not_viable: 'Inviável pelas evidências',
  undetermined: 'Sem dados para avaliar',
};

export const Viability = z.object({
  items: z.array(ViabilityItem).max(17),
  /** Cenários explicitamente condicionais ("se o ticket médio for X, então…"), sem número inventado. */
  scenarios: z.array(z.object({ condition: Text(300), consequence: Text(300) })).max(4),
  verdict: ViabilityVerdict,
});
export type Viability = z.infer<typeof Viability>;

export const RelativeLevel = z.enum(['low', 'medium', 'high', 'unknown']);
export type RelativeLevel = z.infer<typeof RelativeLevel>;
export const RELATIVE_LEVEL_LABELS: Record<RelativeLevel, string> = {
  low: 'Baixo',
  medium: 'Médio',
  high: 'Alto',
  unknown: 'Indeterminado',
};

/** Parte 5.4: alternativa de solução comparada pelo problema que resolve e pelas dependências. */
export const SolutionAlternative = z.object({
  title: Text(160),
  /** Oferta ou solução do catálogo que a atende; null = fora do catálogo ou "nenhum projeto agora". */
  catalogId: Slug.nullable(),
  noAction: z.boolean(),
  fit: QualitativeLevel,
  benefits: Text(400),
  dependencies: z.array(Text(200)).max(6),
  complexity: RelativeLevel,
  risks: z.array(Text(200)).max(6),
  relativeInvestment: RelativeLevel,
  validationSpeed: z.enum(['fast', 'medium', 'slow', 'unknown']),
  evidenceNeeded: z.array(Text(200)).max(6),
});
export type SolutionAlternative = z.infer<typeof SolutionAlternative>;

// -----------------------------------------------------------------------------
// Parte 6 — Diagnóstico multidisciplinar
// -----------------------------------------------------------------------------

export const DiagnosisArea = z.enum([
  'strategy',
  'marketing',
  'brand',
  'technology',
  'product',
  'operations',
]);
export type DiagnosisArea = z.infer<typeof DiagnosisArea>;
export const DIAGNOSIS_AREA_LABELS: Record<DiagnosisArea, string> = {
  strategy: 'Estratégia empresarial',
  marketing: 'Marketing e aquisição',
  brand: 'Marca',
  technology: 'Tecnologia e experiência digital',
  product: 'Produto e oferta',
  operations: 'Operação comercial',
};

export const FindingKind = z.enum(['strength', 'problem', 'opportunity', 'unknown']);
export type FindingKind = z.infer<typeof FindingKind>;
export const FINDING_KIND_LABELS: Record<FindingKind, string> = {
  strength: 'Ponto forte',
  problem: 'Problema observado',
  opportunity: 'Oportunidade',
  unknown: 'Não verificável de fora',
};

export const DiagnosisFinding = z.object({
  area: DiagnosisArea,
  kind: FindingKind,
  text: Text(400),
  basis: Basis,
  evidence: z.array(EvidenceRef).max(8),
});
export type DiagnosisFinding = z.infer<typeof DiagnosisFinding>;

// -----------------------------------------------------------------------------
// Parte 7 — Hipóteses e investigação causal
// -----------------------------------------------------------------------------

/** Parte 5.2: possibilidades de crescimento tratadas como hipóteses estratégicas. */
export const GrowthKind = z.enum([
  'regional_expansion',
  'national_expansion',
  'ecommerce',
  'marketplace',
  'digital_catalog',
  'b2b_sales',
  'new_segments',
  'new_products',
  'new_services',
  'digital_products',
  'recurrence',
  'acquisition_channels',
  'conversion',
  'sales_automation',
  'brand',
  'portfolio',
]);
export type GrowthKind = z.infer<typeof GrowthKind>;
export const GROWTH_KIND_LABELS: Record<GrowthKind, string> = {
  regional_expansion: 'Expansão regional',
  national_expansion: 'Expansão nacional',
  ecommerce: 'E-commerce',
  marketplace: 'Marketplaces',
  digital_catalog: 'Catálogo digital',
  b2b_sales: 'Vendas B2B',
  new_segments: 'Novos segmentos',
  new_products: 'Novos produtos',
  new_services: 'Novos serviços',
  digital_products: 'Produtos digitais',
  recurrence: 'Recorrência',
  acquisition_channels: 'Novos canais de aquisição',
  conversion: 'Melhoria de conversão',
  sales_automation: 'Automação de vendas',
  brand: 'Fortalecimento de marca',
  portfolio: 'Reorganização do portfólio',
};

/** Hipóteses de canal ou expansão: só viram "relevante" com viabilidade sustentada (Cenário 2). */
export const INVESTMENT_GROWTH_KINDS: readonly GrowthKind[] = [
  'regional_expansion',
  'national_expansion',
  'ecommerce',
  'marketplace',
  'digital_catalog',
  'b2b_sales',
];

/** Parte 7: o que a hipótese concluiu. */
export const HypothesisOutcome = z.enum([
  'relevant',
  'conditional',
  'validate',
  'better_alternative',
  'no_opportunity',
]);
export type HypothesisOutcome = z.infer<typeof HypothesisOutcome>;
export const HYPOTHESIS_OUTCOME_LABELS: Record<HypothesisOutcome, string> = {
  relevant: 'Oportunidade relevante',
  conditional: 'Oportunidade condicionada',
  validate: 'Precisa de validação',
  better_alternative: 'Há alternativa mais apropriada',
  no_opportunity: 'Sem oportunidade comprovável',
};

/** Estado depois da contestação: sustentada, enfraquecida ou refutada (Cenário 9). */
export const HypothesisStatus = z.enum(['open', 'supported', 'weakened', 'refuted']);
export type HypothesisStatus = z.infer<typeof HypothesisStatus>;
export const HYPOTHESIS_STATUS_LABELS: Record<HypothesisStatus, string> = {
  open: 'Não contestada',
  supported: 'Resistiu à contestação',
  weakened: 'Enfraquecida na contestação',
  refuted: 'Refutada',
};

export const HypothesisEvent = z.object({
  at: IsoDateTime,
  by: z.enum(['analysis', 'review', 'rules', 'user']),
  status: HypothesisStatus,
  outcome: HypothesisOutcome,
  reason: Text(400),
});
export type HypothesisEvent = z.infer<typeof HypothesisEvent>;

export const ProblemHypothesis = z.object({
  id: z.string().regex(/^H\d{1,2}$/, { message: 'Use H1, H2…' }),
  area: DiagnosisArea,
  growthKind: GrowthKind.nullable(),
  /** 1. Observação inicial. */
  observation: Text(400),
  /** 2. Evidências. */
  evidence: z.array(EvidenceRef).max(10),
  /** 3. Problema hipotético (nunca necessidade declarada pela empresa). */
  problem: Text(400),
  /** 4. Causas alternativas. */
  alternativeCauses: z.array(Text(240)).max(5),
  /** 5. Informações ausentes. */
  missingInfo: z.array(Text(240)).max(8),
  /** 6. Consequências possíveis. */
  consequences: z.array(Text(240)).max(5),
  /** 7. Alternativas de solução comparadas. */
  alternatives: z.array(SolutionAlternative).max(6),
  /** 8. Evidências contrárias. */
  counterEvidence: z.array(BasedText).max(6),
  /** 9. Viabilidade da intervenção. */
  viability: Viability,
  /** 10. Próxima ação recomendada. */
  nextAction: Text(300),
  impact: QualitativeLevel,
  basis: Basis,
  outcome: HypothesisOutcome,
  status: HypothesisStatus,
  history: z.array(HypothesisEvent).max(20),
});
export type ProblemHypothesis = z.infer<typeof ProblemHypothesis>;

/** Resultado da revisão adversarial de uma hipótese (`revisao/v1`). */
export const HypothesisChallenge = z.object({
  hypothesisId: z.string().regex(/^H\d{1,2}$/),
  verdict: z.enum(['sustains', 'weakens', 'refutes']),
  reasons: z.array(Text(400)).min(1).max(6),
  counterEvidence: z.array(BasedText).max(6),
  /** A recomendação serve mais à agência do que ao prospect? (Parte 7, última pergunta) */
  sellerBias: z.boolean(),
});
export type HypothesisChallenge = z.infer<typeof HypothesisChallenge>;

// -----------------------------------------------------------------------------
// Parte 8 — Catálogo de capacidades
// -----------------------------------------------------------------------------

/** O que a agência pode entregar, montado das ofertas ativas e do perfil comercial (sem inventar). */
export const CatalogEntry = z.object({
  id: Slug,
  name: Text(160),
  source: z.enum(['offer', 'profile']),
  problems: z.array(Text(200)).max(20),
  outcomes: z.array(Text(200)).max(10),
  prerequisites: z.array(Text(200)).max(10),
  limitations: z.array(Text(200)).max(10),
  notRecommendedWhen: z.array(Text(200)).max(10),
  needsPartner: z.boolean(),
});
export type CatalogEntry = z.infer<typeof CatalogEntry>;

/** Oportunidade real que a agência não atende diretamente (Cenário 7). */
export const OutsideCapabilityRoute = z.enum(['partner', 'investigate', 'discard']);
export type OutsideCapabilityRoute = z.infer<typeof OutsideCapabilityRoute>;
export const OUTSIDE_CAPABILITY_LABELS: Record<OutsideCapabilityRoute, string> = {
  partner: 'Indicar ou montar parceria',
  investigate: 'Investigar antes de decidir',
  discard: 'Descartar',
};

// -----------------------------------------------------------------------------
// Parte 9, 11 e 17 — Qualificação, demanda e decisão de continuidade
// -----------------------------------------------------------------------------

/** Parte 9: dimensões A a H. Em "esforço", nível alto é desfavorável. */
export const QualificationKey = z.enum([
  'fit',
  'relevance',
  'solution_capacity',
  'timing',
  'viability',
  'accessibility',
  'confidence',
  'effort',
]);
export type QualificationKey = z.infer<typeof QualificationKey>;
export const QUALIFICATION_LABELS: Record<QualificationKey, string> = {
  fit: 'Adequação',
  relevance: 'Relevância da oportunidade',
  solution_capacity: 'Capacidade de solução',
  timing: 'Momento comercial',
  viability: 'Viabilidade',
  accessibility: 'Acessibilidade comercial',
  confidence: 'Confiança',
  effort: 'Esforço comercial',
};

export const QualificationDimension = z.object({
  key: QualificationKey,
  level: QualitativeLevel,
  reason: Text(400),
  evidence: z.array(EvidenceRef).max(8),
});
export type QualificationDimension = z.infer<typeof QualificationDimension>;

/** Parte 9.1: critérios que interrompem ou reduzem a prospecção. */
export const EliminatoryRule = z.enum([
  'opt_out',
  'legal_restriction',
  'outside_markets',
  'no_compatible_offer',
  'duplicate_opportunity',
  'wrong_identity',
  'no_justification',
  'disproportionate_cost',
  'insufficient_information',
]);
export type EliminatoryRule = z.infer<typeof EliminatoryRule>;
export const ELIMINATORY_RULE_LABELS: Record<EliminatoryRule, string> = {
  opt_out: 'Pediu para não ser contatada',
  legal_restriction: 'Impedimento legal ou restrição do canal',
  outside_markets: 'Fora dos mercados atendidos',
  no_compatible_offer: 'Sem oferta compatível no catálogo',
  duplicate_opportunity: 'Já existe oportunidade ativa',
  wrong_identity: 'Identidade da empresa incorreta',
  no_justification: 'Sem justificativa comercial depois de investigação suficiente',
  disproportionate_cost: 'Investigação custaria mais do que o potencial visível',
  insufficient_information: 'Falta informação mínima para uma abordagem responsável',
};

export const EliminatoryHit = z.object({
  rule: EliminatoryRule,
  detail: Text(300),
  /** Quem acusou: o próprio app (opt-out, duplicidade) ou a análise. */
  source: z.enum(['system', 'analysis']),
});
export type EliminatoryHit = z.infer<typeof EliminatoryHit>;

/** Parte 9.2 e 17: decisão de continuidade. */
export const ProspectDecision = z.enum([
  'prospect_now',
  'investigate_more',
  'monitor',
  'low_priority',
  'do_not_prospect',
]);
export type ProspectDecision = z.infer<typeof ProspectDecision>;
export const PROSPECT_DECISION_LABELS: Record<ProspectDecision, string> = {
  prospect_now: 'Prospectar agora',
  investigate_more: 'Investigar mais',
  monitor: 'Monitorar',
  low_priority: 'Baixa prioridade',
  do_not_prospect: 'Não prospectar',
};

export const DecisionFactor = z.object({
  text: Text(300),
  evidence: z.array(EvidenceRef).max(6),
});
export type DecisionFactor = z.infer<typeof DecisionFactor>;

/** Parte 11: o que se sabe sobre a procura da empresa. */
export const DemandClass = z.enum(['explicit', 'indirect_signal', 'inferred', 'unknown']);
export type DemandClass = z.infer<typeof DemandClass>;
export const DEMAND_CLASS_LABELS: Record<DemandClass, string> = {
  explicit: 'Demanda explícita',
  indirect_signal: 'Sinal indireto',
  inferred: 'Oportunidade inferida, sem procura ativa',
  unknown: 'Intenção desconhecida',
};

export const InterlocutorFunction = z.enum([
  'founder',
  'owner',
  'board',
  'marketing',
  'sales',
  'product',
  'technology',
  'operations',
  'other',
]);
export type InterlocutorFunction = z.infer<typeof InterlocutorFunction>;
export const INTERLOCUTOR_FUNCTION_LABELS: Record<InterlocutorFunction, string> = {
  founder: 'Fundador',
  owner: 'Proprietário',
  board: 'Diretoria',
  marketing: 'Marketing',
  sales: 'Comercial',
  product: 'Produto',
  technology: 'Tecnologia',
  operations: 'Operações',
  other: 'Outro responsável compatível',
};

export const Qualification = z.object({
  dimensions: z.array(QualificationDimension).length(8),
  eliminatory: z.array(EliminatoryHit).max(9),
  decision: ProspectDecision,
  /** Por que esta decisão (uma ou duas frases). */
  reason: Text(600),
  positives: z.array(DecisionFactor).max(8),
  negatives: z.array(DecisionFactor).max(8),
  unknowns: z.array(DecisionFactor).max(8),
  demand: DemandClass,
  demandReason: Text(300),
  /** Oportunidade real que a agência não atende diretamente (Cenário 7). */
  outsideCapability: z.object({ route: OutsideCapabilityRoute, reason: Text(300) }).nullable(),
});
export type Qualification = z.infer<typeof Qualification>;

// -----------------------------------------------------------------------------
// Parte 12 e 13 — Estratégia de abordagem
// -----------------------------------------------------------------------------

export const ApproachStyle = z.enum([
  'executive',
  'consultative',
  'direct',
  'informal',
  'technical',
  'exploratory',
]);
export type ApproachStyle = z.infer<typeof ApproachStyle>;
export const APPROACH_STYLE_LABELS: Record<ApproachStyle, string> = {
  executive: 'Executivo',
  consultative: 'Consultivo',
  direct: 'Direto',
  informal: 'Próximo e informal',
  technical: 'Técnico',
  exploratory: 'Exploratório',
};

/** Parte 12.3: profundidade da primeira abordagem. */
export const ApproachDepth = z.enum(['A', 'B', 'C', 'D', 'E', 'F']);
export type ApproachDepth = z.infer<typeof ApproachDepth>;
export const APPROACH_DEPTH_LABELS: Record<ApproachDepth, string> = {
  A: 'Apresentação contextual',
  B: 'Insight consultivo',
  C: 'Hipótese de oportunidade',
  D: 'Proposta direta de conversa',
  E: 'Diagnóstico resumido com permissão',
  F: 'Não abordar',
};

/** Parte 12.5: conquistar resposta, agendar conversa, levantar necessidade ou apresentar proposta. */
export const ContactObjective = z.enum([
  'get_reply',
  'schedule_conversation',
  'discover_need',
  'present_proposal',
]);
export type ContactObjective = z.infer<typeof ContactObjective>;
export const CONTACT_OBJECTIVE_LABELS: Record<ContactObjective, string> = {
  get_reply: 'Conquistar uma resposta',
  schedule_conversation: 'Agendar uma conversa',
  discover_need: 'Levantar a necessidade',
  present_proposal: 'Apresentar uma proposta',
};

export const MessageDensity = z.enum(['short', 'contextual']);
export type MessageDensity = z.infer<typeof MessageDensity>;

export const ApproachStrategy = z.object({
  interlocutor: InterlocutorFunction,
  interlocutorReason: Text(300),
  style: ApproachStyle,
  styleReason: Text(300),
  depth: ApproachDepth,
  depthReason: Text(300),
  objective: ContactObjective,
  density: MessageDensity,
  channel: Text(120).nullable(),
  /** Argumento central, ligado ao objetivo do negócio do prospect. */
  argument: Text(400).nullable(),
  /** O que vale dizer no primeiro contato e o que guardar para a reunião. */
  share: z.array(Text(240)).max(5),
  reserve: z.array(Text(240)).max(5),
  nextStep: Text(300),
  followUpWhen: z.array(Text(240)).max(4),
  stopWhen: z.array(Text(240)).max(4),
});
export type ApproachStrategy = z.infer<typeof ApproachStrategy>;

// -----------------------------------------------------------------------------
// Parte 10 — Especialistas (lentes do método)
// -----------------------------------------------------------------------------

export const SpecialistLens = z.enum([
  'business_intelligence',
  'geographic_market',
  'competitive_intelligence',
  'market_research',
  'brand_strategy',
  'digital_commerce',
  'product_technology',
  'business_economics',
  'opportunity_strategy',
  'sales_intelligence',
  'communication',
  'copywriting',
  'offer_architecture',
  'evidence_review',
  'compliance_review',
]);
export type SpecialistLens = z.infer<typeof SpecialistLens>;
export const SPECIALIST_LENS_LABELS: Record<SpecialistLens, string> = {
  business_intelligence: 'Inteligência de negócio',
  geographic_market: 'Mercado geográfico',
  competitive_intelligence: 'Inteligência competitiva',
  market_research: 'Pesquisa de mercado',
  brand_strategy: 'Estratégia de marca',
  digital_commerce: 'Comércio digital',
  product_technology: 'Produto e tecnologia',
  business_economics: 'Economia do negócio',
  opportunity_strategy: 'Estratégia de oportunidade',
  sales_intelligence: 'Inteligência de vendas',
  communication: 'Comunicação e comportamento',
  copywriting: 'Redação B2B',
  offer_architecture: 'Arquitetura da oferta',
  evidence_review: 'Revisão de evidências',
  compliance_review: 'Revisão de conformidade',
};

// -----------------------------------------------------------------------------
// Parte 18 — Dossiê
// -----------------------------------------------------------------------------

export const NextActionKind = z.enum(['research', 'monitor', 'contact', 'schedule', 'discard']);
export type NextActionKind = z.infer<typeof NextActionKind>;
export const NEXT_ACTION_LABELS: Record<NextActionKind, string> = {
  research: 'Pesquisar mais',
  monitor: 'Acompanhar',
  contact: 'Preparar o contato',
  schedule: 'Agendar conversa',
  discard: 'Descartar',
};

/** O topo do dossiê: o que o usuário precisa para decidir sem ler as evidências (Parte 18 e 22). */
export const ExecutiveSummary = z.object({
  whyAttention: Text(400),
  opportunity: Text(400).nullable(),
  evidence: Text(400),
  /** Valor potencial sem número inventado (resultado pretendido, não promessa). */
  potentialValue: Text(400).nullable(),
  solution: Text(300).nullable(),
  confidence: QualitativeLevel,
  nextAction: NextActionKind,
  howToApproach: Text(400).nullable(),
});
export type ExecutiveSummary = z.infer<typeof ExecutiveSummary>;

/** Aviso que a conferência do app acrescenta (o que mudou e por quê). */
export const StrategicWarning = z.object({
  code: Slug,
  message: Text(400),
});
export type StrategicWarning = z.infer<typeof StrategicWarning>;

export const StrategicDossier = z.object({
  version: z.literal(STRATEGIC_VERSION),
  lenses: z.array(z.object({ lens: SpecialistLens, why: Text(240) })).max(15),
  summary: ExecutiveSummary,
  business: BusinessProfile,
  geography: GeoProfile,
  competitors: z.array(Competitor).max(24),
  discardedCompetitors: z.array(DiscardedCompetitor).max(24),
  market: z.array(MarketObservation).max(12),
  diagnosis: z.array(DiagnosisFinding).max(24),
  /** Visão integrada das seis áreas (Parte 6.7). */
  integratedView: Text(800).nullable(),
  hypotheses: z.array(ProblemHypothesis).max(6),
  /** Hipótese principal (id) ou null quando nenhuma se sustenta. */
  principalId: z
    .string()
    .regex(/^H\d{1,2}$/)
    .nullable(),
  qualification: Qualification,
  approach: ApproachStrategy,
  /** O que falta confirmar (com a empresa ou em nova pesquisa) antes de concluir. */
  toConfirm: z.array(Text(300)).max(20),
  warnings: z.array(StrategicWarning).max(40),
});
export type StrategicDossier = z.infer<typeof StrategicDossier>;

/** Ordem de força das bases, da mais fraca para a mais forte ("desconhecido" fica fora). */
export const BASIS_STRENGTH: Record<Exclude<Basis, 'unknown'>, number> = {
  hypothetical: 0,
  inferred: 1,
  declared: 2,
  confirmed: 3,
};

// -----------------------------------------------------------------------------
// Parte 15 — Pipeline: motivos de perda e descarte
// -----------------------------------------------------------------------------

export const LossReason = z.enum([
  'no_fit',
  'problem_not_confirmed',
  'outside_capability',
  'bad_timing',
  'declared_no_interest',
  'budget_mismatch',
  'competitor_chosen',
  'no_reply_after_cadence',
  'invalid_contact',
  'communication_restriction',
  'insufficient_evidence',
  'other',
]);
export type LossReason = z.infer<typeof LossReason>;
export const LOSS_REASON_LABELS: Record<LossReason, string> = {
  no_fit: 'Falta de aderência',
  problem_not_confirmed: 'Problema não confirmado',
  outside_capability: 'Solução fora da capacidade',
  bad_timing: 'Momento desfavorável',
  declared_no_interest: 'Falta de interesse declarada',
  budget_mismatch: 'Orçamento incompatível informado',
  competitor_chosen: 'Concorrente escolhido',
  no_reply_after_cadence: 'Sem resposta após a cadência',
  invalid_contact: 'Contato inválido',
  communication_restriction: 'Restrição de comunicação',
  insufficient_evidence: 'Evidências insuficientes',
  other: 'Outro motivo (descreva)',
};

/** Grupos para aprender com as perdas sem confundir silêncio com recusa (Parte 15). */
export const LossGroup = z.enum([
  'rejection',
  'no_reply',
  'invalid_contact',
  'our_filter',
  'restriction',
  'other',
]);
export type LossGroup = z.infer<typeof LossGroup>;
export const LOSS_GROUP_LABELS: Record<LossGroup, string> = {
  rejection: 'Recusa informada pela empresa',
  no_reply: 'Sem resposta após a cadência',
  invalid_contact: 'Contato inválido',
  our_filter: 'Descartada pela análise',
  restriction: 'Restrição de comunicação',
  other: 'Outros motivos',
};
export const LOSS_REASON_GROUP: Record<LossReason, LossGroup> = {
  no_fit: 'our_filter',
  problem_not_confirmed: 'our_filter',
  outside_capability: 'our_filter',
  bad_timing: 'our_filter',
  insufficient_evidence: 'our_filter',
  declared_no_interest: 'rejection',
  budget_mismatch: 'rejection',
  competitor_chosen: 'rejection',
  no_reply_after_cadence: 'no_reply',
  invalid_contact: 'invalid_contact',
  communication_restriction: 'restriction',
  other: 'other',
};
