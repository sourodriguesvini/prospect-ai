// Dossiê estratégico (analise/v2, doc 19): normaliza o que o Claude devolveu no formato do
// contrato StrategicDossier e aplica as regras puras do domínio (finalizeStrategic). O modelo
// propõe; base de cada conclusão, desfecho das hipóteses, decisão e abordagem saem das regras.
// Funções puras: recebem dados, devolvem dados.
import {
  ApproachDepth,
  ApproachStyle,
  Basis,
  BusinessModel,
  ChannelKind,
  ChannelRole,
  CompetitionScenario,
  CompetitorCategory,
  ContactObjective,
  DiagnosisArea,
  ELIMINATORY_RULE_LABELS,
  EliminatoryRule,
  FindingKind,
  GeoDimensionKey,
  GrowthKind,
  HypothesisChallenge,
  HypothesisOutcome,
  InterlocutorFunction,
  MarketReach,
  MarketScope,
  MaturityArea,
  MessageDensity,
  OfferingKind,
  OperationType,
  OverlapAxis,
  PROSPECT_DECISION_LABELS,
  PricePositioning,
  ProspectDecision,
  QualificationKey,
  RadiusKind,
  RelativeLevel,
  RevenueModel,
  STRATEGIC_VERSION,
  SalesPresence,
  SpecialistLens,
  StrategicDossier,
  ViabilityVariable,
  ViabilityVerdict,
  finalizeStrategic,
  legacyDimensions,
  legacyRecommendation,
} from '../vendor/dominio.js';
import { hostOf, list, oneOf, str, urlKey } from './dom.js';
import { confidenceOf, quoteFound, sourceCheck } from './evidence.js';

const LEVELS = ['high', 'medium', 'low', 'unknown'];
const SLUG = /^[a-z0-9]+(?:[-_][a-z0-9]+)*$/;
const EVIDENCE_ID = /^E\d{1,3}$/;
const DATE = /^\d{4}(-\d{2}(-\d{2})?)?$/;

/** Veredito antigo (telas, Monitoramento) a partir da decisão nova. */
export const VERDICT_BY_RECOMMENDATION = {
  approach: 'vale_abordar',
  deepen_research: 'falta_informacao',
  deprioritize: 'nao_priorizar',
};

const text = (value, max) => str(value, max) || null;
const texts = (value, maxItems, size) =>
  list(value, maxItems)
    .map((x) => str(x, size))
    .filter(Boolean);
const enums = (value, options, max = options.length) =>
  [...new Set(list(value, 40).filter((x) => options.includes(x)))].slice(0, max);

/**
 * Ids das evidências na ordem em que ficam depois da normalização (E1, E2…), o mapa do id que o
 * modelo escreveu para o id da posição e a data de publicação de cada uma (vazia se não veio).
 * Usa o mesmo filtro de normalizeResult (sem afirmação, fora).
 */
export function evidenceIdMap(rawEvidence) {
  const map = new Map();
  const ids = [];
  const published = [];
  for (const e of list(rawEvidence, 60)) {
    if (!str(e?.statement, 600)) continue;
    const id = `E${ids.length + 1}`;
    ids.push(id);
    const date = str(e?.published, 10);
    published.push(DATE.test(date) ? date : '');
    const own = str(e?.id, 10).toUpperCase();
    if (EVIDENCE_ID.test(own) && !map.has(own)) map.set(own, id);
  }
  return { ids, map, published };
}

function makeNormalizer(refMap) {
  const refs = (value, max = 8) =>
    [
      ...new Set(
        list(value, 20)
          .map((r) => refMap.get(str(r, 10).toUpperCase()))
          .filter(Boolean),
      ),
    ].slice(0, max);
  const basis = (value) => oneOf(value, Basis.options, 'hypothetical');
  const based = (o, max = 400) => {
    const t = text(o?.text, max);
    return t ? { text: t, basis: basis(o?.basis), evidence: refs(o?.evidence) } : null;
  };
  const basedList = (value, max) =>
    list(value, max * 2)
      .map((o) => based(o))
      .filter(Boolean)
      .slice(0, max);
  return { refs, basis, based, basedList };
}

/** Saída do modelo (campo `strategic`) no formato do contrato, antes das regras. */
export function normalizeStrategicDraft(raw, refMap) {
  const { refs, basis, based, basedList } = makeNormalizer(refMap);
  const o = raw && typeof raw === 'object' ? raw : {};
  const b = o.business || {};
  const g = o.geography || {};
  const q = o.qualification || {};
  const a = o.approach || {};
  const s = o.summary || {};

  // Hipóteses: ids pela posição (H1…), com o mapa do id do modelo para a principal.
  const hypothesisMap = new Map();
  const hypotheses = [];
  for (const h of list(o.hypotheses, 8)) {
    const problem = text(h?.problem, 400);
    const observation = text(h?.observation, 400);
    if (!problem || !observation || hypotheses.length >= 6) continue;
    const id = `H${hypotheses.length + 1}`;
    const own = str(h?.id, 4).toUpperCase();
    if (own && !hypothesisMap.has(own)) hypothesisMap.set(own, id);
    const v = h?.viability || {};
    hypotheses.push({
      id,
      area: oneOf(h?.area, DiagnosisArea.options, 'strategy'),
      growthKind: GrowthKind.options.includes(h?.growthKind) ? h.growthKind : null,
      observation,
      evidence: refs(h?.evidence, 10),
      problem,
      alternativeCauses: texts(h?.alternativeCauses, 5, 240),
      missingInfo: texts(h?.missingInfo, 8, 240),
      consequences: texts(h?.consequences, 5, 240),
      alternatives: list(h?.alternatives, 6)
        .map((x) => {
          const title = text(x?.title, 160);
          if (!title) return null;
          const catalogId = str(x?.catalogId, 60).toLowerCase();
          return {
            title,
            catalogId: SLUG.test(catalogId) ? catalogId : null,
            noAction: x?.noAction === true,
            fit: oneOf(x?.fit, LEVELS, 'unknown'),
            benefits: text(x?.benefits, 400) || 'Benefício não descrito.',
            dependencies: texts(x?.dependencies, 6, 200),
            complexity: oneOf(x?.complexity, RelativeLevel.options, 'unknown'),
            risks: texts(x?.risks, 6, 200),
            relativeInvestment: oneOf(x?.relativeInvestment, RelativeLevel.options, 'unknown'),
            validationSpeed: oneOf(
              x?.validationSpeed,
              ['fast', 'medium', 'slow', 'unknown'],
              'unknown',
            ),
            evidenceNeeded: texts(x?.evidenceNeeded, 6, 200),
          };
        })
        .filter(Boolean),
      counterEvidence: basedList(h?.counterEvidence, 6),
      viability: {
        items: list(v.items, 20)
          .filter((i) => ViabilityVariable.options.includes(i?.variable))
          .map((i) => {
            const value = text(i?.value, 300);
            const known = i?.status === 'known' && value;
            return {
              variable: i.variable,
              status: known ? 'known' : 'to_obtain',
              value: known ? value : null,
              basis: known ? basis(i?.basis) : 'unknown',
              evidence: known ? refs(i?.evidence) : [],
            };
          })
          .slice(0, 17),
        scenarios: list(v.scenarios, 4)
          .map((x) => ({
            condition: text(x?.condition, 300),
            consequence: text(x?.consequence, 300),
          }))
          .filter((x) => x.condition && x.consequence),
        verdict: oneOf(v.verdict, ViabilityVerdict.options, 'undetermined'),
      },
      nextAction:
        text(h?.nextAction, 300) || 'Definir a próxima ação depois de validar a hipótese.',
      impact: oneOf(h?.impact, LEVELS, 'unknown'),
      basis: basis(h?.basis),
      outcome: oneOf(h?.outcome, HypothesisOutcome.options, 'validate'),
      status: 'open',
      history: [],
    });
  }
  const principalId = hypothesisMap.get(str(o.principalId, 4).toUpperCase()) || null;

  const dims = q.dimensions && typeof q.dimensions === 'object' ? q.dimensions : {};
  const factor = (value) =>
    list(value, 12)
      .map((f) => ({ text: text(f?.text, 300), evidence: refs(f?.evidence, 6) }))
      .filter((f) => f.text)
      .slice(0, 8);
  const route = ['partner', 'investigate', 'discard'].includes(q.outsideCapability?.route)
    ? q.outsideCapability.route
    : null;
  const km = Number.isInteger(g.deliveryRadius?.km) ? g.deliveryRadius.km : 0;

  return {
    version: STRATEGIC_VERSION,
    lenses: list(o.lenses, 15)
      .filter((l) => SpecialistLens.options.includes(l?.lens))
      .map((l) => ({
        lens: l.lens,
        why: text(l?.why, 240) || 'Lente escolhida para esta empresa.',
      })),
    summary: {
      whyAttention: text(s.whyAttention, 400) || 'Resumo não informado pela análise.',
      opportunity: text(s.opportunity, 400),
      evidence: text(s.evidence, 400) || 'Veja as evidências abaixo.',
      potentialValue: text(s.potentialValue, 400),
      solution: text(s.solution, 300),
      confidence: oneOf(s.confidence, LEVELS, 'low'),
      nextAction: 'research',
      howToApproach: text(s.howToApproach, 400),
    },
    business: {
      models: enums(b.models, BusinessModel.options),
      offerings: enums(b.offerings, OfferingKind.options),
      revenueModels: enums(b.revenueModels, RevenueModel.options),
      operations: enums(b.operations, OperationType.options),
      summary: based(b.summary),
      channels: list(b.channels, 30)
        .filter(
          (c) => ChannelRole.options.includes(c?.role) && ChannelKind.options.includes(c?.kind),
        )
        .map((c) => ({
          role: c.role,
          kind: c.kind,
          detail: text(c?.detail, 200),
          basis: basis(c?.basis),
          evidence: refs(c?.evidence),
        }))
        .slice(0, 24),
      intermediaries: basedList(b.intermediaries, 8),
      pricePositioning: oneOf(b.pricePositioning, PricePositioning.options, 'unknown'),
      segments: basedList(b.segments, 8),
      capacity: basedList(b.capacity, 16),
      maturity: list(b.maturity, 20)
        .filter((m) => MaturityArea.options.includes(m?.area) && text(m?.note, 300))
        .map((m) => ({
          area: m.area,
          level: oneOf(m?.level, LEVELS, 'unknown'),
          note: text(m.note, 300),
          basis: basis(m?.basis),
          evidence: refs(m?.evidence),
        }))
        .slice(0, 11),
      mismatch: based(b.mismatch),
    },
    geography: {
      dimensions: list(g.dimensions, 20)
        .filter((d) => GeoDimensionKey.options.includes(d?.key))
        .map((d) => {
          const value = text(d?.value, 400);
          return {
            key: d.key,
            value,
            basis: value ? basis(d?.basis) : 'unknown',
            evidence: value ? refs(d?.evidence) : [],
          };
        })
        .slice(0, 10),
      reach: oneOf(g.reach, MarketReach.options, 'unknown'),
      presence: oneOf(g.presence, SalesPresence.options, 'unknown'),
      deliveryRadius:
        km >= 1 && km <= 5000
          ? {
              km,
              kind: oneOf(g.deliveryRadius?.kind, RadiusKind.options, 'unknown'),
              basis: basis(g.deliveryRadius?.basis),
              evidence: refs(g.deliveryRadius?.evidence),
            }
          : null,
      reason: text(g.reason, 400),
    },
    competitors: list(o.competitors, 30)
      .filter((c) => text(c?.name, 160))
      .map((c) => ({
        name: text(c.name, 160),
        website: text(c?.website, 300),
        category: oneOf(c?.category, CompetitorCategory.options, 'indirect'),
        scenario: oneOf(c?.scenario, CompetitionScenario.options, 'current'),
        location: text(c?.location, 160),
        overlap: enums(c?.overlap, OverlapAxis.options),
        why: text(c?.why, 400) || 'Motivo não informado.',
        differentiator: text(c?.differentiator, 300),
        basis: basis(c?.basis),
        evidence: refs(c?.evidence),
      }))
      .slice(0, 24),
    discardedCompetitors: [],
    market: list(o.market, 16)
      .filter((m) => text(m?.text, 400))
      .map((m) => ({
        text: text(m.text, 400),
        // Sem escopo dito, o dado não é tratado como da empresa (Parte 5.1).
        scope: oneOf(m?.scope, MarketScope.options, 'national'),
        date: DATE.test(str(m?.date, 10)) ? str(m.date, 10) : null,
        basis: basis(m?.basis),
        evidence: refs(m?.evidence),
      }))
      .slice(0, 12),
    diagnosis: list(o.diagnosis, 30)
      .filter((f) => DiagnosisArea.options.includes(f?.area) && text(f?.text, 400))
      .map((f) => ({
        area: f.area,
        kind: oneOf(f?.kind, FindingKind.options, 'unknown'),
        text: text(f.text, 400),
        basis: basis(f?.basis),
        evidence: refs(f?.evidence),
      }))
      .slice(0, 24),
    integratedView: text(o.integratedView, 800),
    hypotheses,
    principalId,
    qualification: {
      dimensions: QualificationKey.options.map((key) => ({
        key,
        level: oneOf(dims[key]?.level, LEVELS, 'unknown'),
        reason: text(dims[key]?.reason, 400) || 'Sem avaliação nesta análise.',
        evidence: refs(dims[key]?.evidence),
      })),
      eliminatory: list(q.eliminatory, 12)
        .filter((e) => EliminatoryRule.options.includes(e?.rule))
        .map((e) => ({
          rule: e.rule,
          detail: text(e?.detail, 300) || ELIMINATORY_RULE_LABELS[e.rule],
          source: 'analysis',
        }))
        .slice(0, 9),
      decision: oneOf(q.decision, ProspectDecision.options, 'investigate_more'),
      reason: text(q.reason, 600) || 'Motivo não informado pela análise.',
      positives: factor(q.positives),
      negatives: factor(q.negatives),
      unknowns: factor(q.unknowns),
      demand: 'unknown',
      demandReason: 'A classificar pelas regras.',
      outsideCapability: route
        ? {
            route,
            reason:
              text(q.outsideCapability?.reason, 300) ||
              'Oportunidade fora das competências cadastradas.',
          }
        : null,
    },
    approach: {
      interlocutor: oneOf(a.interlocutor, InterlocutorFunction.options, 'other'),
      interlocutorReason: text(a.interlocutorReason, 300) || 'Função não justificada pela análise.',
      style: oneOf(a.style, ApproachStyle.options, 'consultative'),
      styleReason: text(a.styleReason, 300) || 'Estilo não justificado pela análise.',
      depth: oneOf(a.depth, ApproachDepth.options, 'F'),
      depthReason: text(a.depthReason, 300) || 'Profundidade não justificada pela análise.',
      objective: oneOf(a.objective, ContactObjective.options, 'get_reply'),
      density: oneOf(a.density, MessageDensity.options, 'short'),
      channel: text(a.channel, 120),
      argument: text(a.argument, 400),
      share: texts(a.share, 5, 240),
      reserve: texts(a.reserve, 5, 240),
      nextStep: text(a.nextStep, 300) || 'Definir o próximo passo.',
      followUpWhen: texts(a.followUpWhen, 4, 240),
      stopWhen: texts(a.stopWhen, 4, 240),
    },
    toConfirm: texts(o.toConfirm, 20, 300),
    warnings: [],
  };
}

/** Como cada evidência ficou depois da conferência (entrada das regras de base). */
export function standingsOf(evidence, website) {
  const own = hostOf(website || '');
  return evidence
    .filter((e) => e.id)
    .map((e) => {
      const host = hostOf(e.sourceUrl || '');
      return {
        id: e.id,
        kind: e.shownKind,
        opened: e.check === 'opened',
        ownSource: Boolean(own && host && (host === own || host.endsWith(`.${own}`))),
      };
    });
}

/** Acontecimentos para classificar a demanda (só os tipos conhecidos). */
export const demandEventsOf = (events) =>
  events
    .filter((e) => e.type)
    .map((e) => ({ type: e.type, date: e.date || null, verified: e.check === 'opened' }));

/**
 * Aplica as regras ao rascunho e devolve o dossiê conferido. Se o resultado sair do contrato
 * (defeito nosso), o dossiê fica mesmo assim, com o aviso.
 */
export function finishStrategic(draft, ctx) {
  const dossier = finalizeStrategic({ draft, ...ctx });
  const parsed = StrategicDossier.safeParse(dossier);
  if (!parsed.success) {
    dossier.warnings = [
      ...dossier.warnings.slice(0, 39),
      {
        code: 'formato-conferido',
        message:
          'Parte do dossiê estratégico saiu fora do formato esperado; confira antes de usar.',
      },
    ];
  }
  return dossier;
}

/**
 * Tese de compatibilidade (Conversas, Monitoramento, Copiloto) a partir do dossiê estratégico.
 * Quando as regras (ou a revisão) trocam a hipótese principal, o ângulo principal da tese passa a
 * ser o da nova principal; sem principal, a tese fica sem ângulo (só conversa).
 * @param proposedPrincipalId principal de quando a tese foi escrita; undefined não mexe no ângulo
 */
export function alignThesis(thesis, dossier, proposedDecision, proposedPrincipalId) {
  const q = dossier.qualification;
  const recommendation = legacyRecommendation(q.decision);
  const aligned = {
    ...thesis,
    verdict: VERDICT_BY_RECOMMENDATION[recommendation],
    dimensions: legacyDimensions(q.dimensions),
  };
  if (q.decision !== proposedDecision || !thesis.headline) {
    aligned.headline = `${PROSPECT_DECISION_LABELS[q.decision]}: ${q.reason}`.slice(0, 300);
  }
  if (
    proposedPrincipalId !== undefined &&
    (dossier.principalId ?? null) !== (proposedPrincipalId ?? null)
  ) {
    const principal = dossier.hypotheses.find((x) => x.id === dossier.principalId) || null;
    aligned.mainAngle = principal
      ? {
          title: principal.problem.slice(0, 200),
          context: principal.observation.slice(0, 700),
          problem: principal.problem.slice(0, 500),
        }
      : { title: '', context: '', problem: '' };
  }
  return aligned;
}

/** Evidências novas que uma revisão pode acrescentar ao ledger. */
const MAX_REVIEW_EVIDENCE = 12;
/** Tipo da evidência nova pela base que a revisão declarou (a página e o trecho ainda conferem). */
const KIND_BY_BASIS = {
  confirmed: 'fact',
  declared: 'fact',
  inferred: 'inference',
  hypothetical: 'hypothesis',
  unknown: 'hypothesis',
};

/**
 * Saída da revisão crítica (revisao/v1) no formato do contrato. Contraevidência com página nova
 * entra no ledger como evidência nova, com o tipo pela base declarada e conferida pelo rastro da
 * revisão: fato só fica fato com a página aberta e o trecho achado no texto recebido dela; senão
 * aparece como hipótese, como na análise. Hipóteses que o dossiê não tem são ignoradas. Os ids
 * novos seguem o maior id do ledger e são dados só às evidências que ficam (sem buracos).
 * @param raw saída do Claude
 * @param ctx {evidence, sources, hypothesisIds, today}: evidências já conferidas da análise, rastro
 *   da revisão, ids das hipóteses do dossiê e a data de hoje (AAAA-MM-DD). A data de publicação
 *   só fica com a página aberta e quando não é posterior a hoje.
 */
export function normalizeReview(raw, { evidence, sources, hypothesisIds = null, today = '' }) {
  const known = new Set(evidence.map((e) => e.id).filter(Boolean));
  const hypotheses = hypothesisIds ? new Set(hypothesisIds) : null;
  const pending = [];
  const challenges = [];
  const seen = new Set();
  for (const c of list(raw?.challenges, 12)) {
    const hypothesisId = str(c?.hypothesisId, 4).toUpperCase();
    const verdict = c?.verdict;
    if (!/^H\d{1,2}$/.test(hypothesisId) || seen.has(hypothesisId)) continue;
    if (hypotheses && !hypotheses.has(hypothesisId)) continue;
    if (!['sustains', 'weakens', 'refutes'].includes(verdict)) continue;
    seen.add(hypothesisId);
    const reasons = texts(c?.reasons, 4, 400);
    const counterEvidence = [];
    for (const x of list(c?.counterEvidence, 6)) {
      const statement = text(x?.text, 400);
      if (!statement) continue;
      const basis = oneOf(x?.basis, Basis.options, 'hypothetical');
      const refs = [
        ...new Set(
          list(x?.evidence, 8)
            .map((r) => str(r, 10).toUpperCase())
            .filter((r) => known.has(r)),
        ),
      ];
      const url = str(x?.sourceUrl, 500);
      if (/^https:\/\//i.test(url) && pending.length < MAX_REVIEW_EVIDENCE) {
        const check = sourceCheck(url, sources);
        const opened = check === 'opened';
        const page = sources?.texts?.get(urlKey(url))?.text || '';
        const given = str(x?.quote, 600);
        // Trecho que não está no texto recebido da página não conta como citação.
        const quote = opened && given && quoteFound(given, page) ? given : '';
        const kind = KIND_BY_BASIS[basis];
        const confirmed = kind !== 'fact' || (opened && Boolean(quote));
        const reasoning = 'Contraevidência encontrada na revisão crítica.';
        const date = str(x?.published, 10);
        const published = opened && DATE.test(date) && (!today || date <= today) ? date : '';
        const tempId = `R${pending.length + 1}`;
        pending.push({
          id: tempId,
          kind,
          topic: 'outro',
          statement,
          sourceUrl: url,
          quote,
          reasoning,
          published,
          check,
          shownKind: confirmed ? kind : 'hypothesis',
          unconfirmedFact: !confirmed,
          confidence: confidenceOf(kind, check, { quote, reasoning }),
          fromReview: true,
        });
        refs.push(tempId);
      }
      counterEvidence.push({ text: statement, basis, evidence: refs.slice(0, 8) });
    }
    challenges.push({
      hypothesisId,
      verdict,
      reasons: reasons.length ? reasons : ['A revisão não explicou o veredito.'],
      counterEvidence: counterEvidence.slice(0, 6),
      sellerBias: c?.sellerBias === true,
    });
  }
  // Só ficam as evidências novas que alguma contraevidência aceita cita; os ids saem em sequência.
  const cited = new Set(challenges.flatMap((c) => c.counterEvidence.flatMap((x) => x.evidence)));
  let last = Math.max(0, ...[...known].map((id) => Number(id.slice(1)) || 0));
  const ids = new Map();
  const added = [];
  for (const e of pending) {
    if (!cited.has(e.id) || last >= 999) continue;
    last += 1;
    ids.set(e.id, `E${last}`);
    added.push({ ...e, id: `E${last}` });
  }
  const valid = [];
  for (const c of challenges) {
    const challenge = {
      ...c,
      counterEvidence: c.counterEvidence.map((x) => ({
        ...x,
        evidence: x.evidence.flatMap((r) => (ids.has(r) ? [ids.get(r)] : known.has(r) ? [r] : [])),
      })),
    };
    if (HypothesisChallenge.safeParse(challenge).success) valid.push(challenge);
  }
  return { challenges: valid, added, notes: str(raw?.notes, 600) };
}
