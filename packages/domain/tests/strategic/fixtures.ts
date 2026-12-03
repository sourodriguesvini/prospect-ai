import {
  QualificationKey,
  STRATEGIC_VERSION,
  type ApproachStrategy,
  type CatalogEntry,
  type Competitor,
  type ProblemHypothesis,
  type QualificationDimension,
  type QualitativeLevel,
  type StrategicDossier,
} from '@prospector/contracts';
import type { EvidenceStanding, StrategicInput } from '../../src/strategic';

/**
 * Fixtures SINTÉTICAS dos cenários da diretriz (Parte 24). Nenhuma empresa aqui existe: nomes
 * terminam em "(sintético)" e servem só para testar as regras. A validação com empresas reais é
 * feita à parte (doc 19, E7) e não se mistura com estes testes.
 */
export const SYNTHETIC = true;

export const TODAY = '2026-12-03';
export const NOW = '2026-12-03T12:00:00.000Z';

export const fact = (id: string, ownSource = false): EvidenceStanding => ({
  id,
  kind: 'fact',
  opened: true,
  ownSource,
});
export const seenFact = (id: string): EvidenceStanding => ({
  id,
  kind: 'hypothesis',
  opened: false,
  ownSource: false,
});
export const inference = (id: string): EvidenceStanding => ({
  id,
  kind: 'inference',
  opened: false,
  ownSource: false,
});

export const CATALOG: CatalogEntry[] = [
  {
    id: 'identidade-visual',
    name: 'Identidade visual',
    source: 'offer',
    problems: ['Marca incoerente entre canais'],
    outcomes: [],
    prerequisites: [],
    limitations: [],
    notRecommendedWhen: ['Marca consistente e recente'],
    needsPartner: false,
  },
  {
    id: 'experiencia-digital',
    name: 'Experiência digital e e-commerce',
    source: 'offer',
    problems: ['Jornada de compra com atrito'],
    outcomes: [],
    prerequisites: [],
    limitations: [],
    notRecommendedWhen: [],
    needsPartner: false,
  },
  {
    id: 'catalogo-digital',
    name: 'Catálogo digital com venda assistida',
    source: 'profile',
    problems: ['Sem canal digital de consulta'],
    outcomes: [],
    prerequisites: [],
    limitations: [],
    notRecommendedWhen: [],
    needsPartner: false,
  },
];

export function dims(
  levels: Partial<Record<QualificationKey, QualitativeLevel>>,
  reasons: Partial<Record<QualificationKey, string>> = {},
): QualificationDimension[] {
  return QualificationKey.options.map((key) => ({
    key,
    level: levels[key] ?? 'medium',
    reason: reasons[key] ?? `Avaliação sintética de ${key}.`,
    evidence: [],
  }));
}

export function competitor(partial: Partial<Competitor> & Pick<Competitor, 'name'>): Competitor {
  return {
    website: null,
    category: 'direct',
    scenario: 'current',
    location: null,
    overlap: ['products', 'audience'],
    why: 'Disputa os mesmos compradores (sintético).',
    differentiator: null,
    basis: 'confirmed',
    evidence: ['E1'],
    ...partial,
  };
}

export function hypothesis(partial: Partial<ProblemHypothesis> = {}): ProblemHypothesis {
  return {
    id: 'H1',
    area: 'technology',
    growthKind: null,
    observation: 'A jornada de compra tem etapas manuais (sintético).',
    evidence: ['E1'],
    problem: 'Atrito na compra pode reduzir a conversão (hipótese).',
    alternativeCauses: ['Público prefere comprar por telefone'],
    missingInfo: ['Taxa de conversão atual'],
    consequences: ['Clientes desistem no orçamento'],
    alternatives: [
      {
        title: 'Redesenho da jornada de compra',
        catalogId: 'experiencia-digital',
        noAction: false,
        fit: 'high',
        benefits: 'Menos etapas até o pedido.',
        dependencies: [],
        complexity: 'medium',
        risks: [],
        relativeInvestment: 'medium',
        validationSpeed: 'medium',
        evidenceNeeded: [],
      },
    ],
    counterEvidence: [],
    viability: { items: [], scenarios: [], verdict: 'undetermined' },
    nextAction: 'Confirmar a conversão com a empresa.',
    impact: 'high',
    basis: 'confirmed',
    outcome: 'relevant',
    status: 'open',
    history: [],
    ...partial,
  };
}

export function approach(partial: Partial<ApproachStrategy> = {}): ApproachStrategy {
  return {
    interlocutor: 'marketing',
    interlocutorReason: 'Responde pela aquisição (sintético).',
    style: 'consultative',
    styleReason: 'Observação fundamentada.',
    depth: 'C',
    depthReason: 'Hipótese com evidência.',
    objective: 'schedule_conversation',
    density: 'contextual',
    channel: 'E-mail comercial do site',
    argument: 'Jornada de compra mais curta.',
    share: ['Uma observação sobre o fluxo de pedido'],
    reserve: ['Diagnóstico completo'],
    nextStep: 'Propor conversa de 20 minutos.',
    followUpWhen: [],
    stopWhen: [],
    ...partial,
  };
}

export function draft(partial: Partial<StrategicDossier> = {}): StrategicDossier {
  return {
    version: STRATEGIC_VERSION,
    lenses: [],
    summary: {
      whyAttention: 'Empresa sintética com sinais de oportunidade.',
      opportunity: 'Melhorar a jornada de compra.',
      evidence: 'Páginas do site conferidas.',
      potentialValue: 'Compra com menos etapas (resultado pretendido).',
      solution: 'Experiência digital.',
      confidence: 'medium',
      nextAction: 'contact',
      howToApproach: 'Consultivo, com uma observação concreta.',
    },
    business: {
      models: ['b2c'],
      offerings: ['physical_products'],
      revenueModels: ['one_time'],
      operations: ['retail'],
      summary: { text: 'Vende produtos ao consumidor final.', basis: 'declared', evidence: ['E1'] },
      channels: [],
      intermediaries: [],
      pricePositioning: 'mid',
      segments: [],
      capacity: [],
      maturity: [],
      mismatch: null,
    },
    geography: {
      dimensions: [],
      reach: 'regional',
      presence: 'physical',
      deliveryRadius: null,
      reason: null,
    },
    competitors: [],
    discardedCompetitors: [],
    market: [],
    diagnosis: [],
    integratedView: null,
    hypotheses: [hypothesis()],
    principalId: 'H1',
    qualification: {
      dimensions: dims({
        fit: 'high',
        relevance: 'high',
        solution_capacity: 'high',
        confidence: 'medium',
      }),
      eliminatory: [],
      decision: 'prospect_now',
      reason: 'Oportunidade sustentada (sintético).',
      positives: [],
      negatives: [],
      unknowns: [],
      demand: 'inferred',
      demandReason: 'Sem procura ativa.',
      outsideCapability: null,
    },
    approach: approach(),
    toConfirm: [],
    warnings: [],
    ...partial,
  };
}

export function input(partial: Partial<StrategicInput> = {}): StrategicInput {
  return {
    draft: draft(),
    standings: [fact('E1'), fact('E2'), inference('E3')],
    catalog: CATALOG,
    events: [],
    systemHits: [],
    priorRelationship: false,
    companyCity: null,
    today: TODAY,
    now: NOW,
    ...partial,
  };
}
