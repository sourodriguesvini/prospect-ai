// Conversas e aprovações (A4 do ADR-0022): oportunidades, estratégia de abordagem com o primeiro
// rascunho, mensagens versionadas, aprovação travada pelo conteúdo (hash do texto, 72 horas),
// contatos e respostas registrados por você, follow-ups, etapas e "Não contatar". Mesmas regras do
// Prospector (packages/domain, pelo js/vendor/dominio.js). O app nunca envia nada: quem envia é
// você, fora do app (regra 2). A supressão é conferida na aprovação e no registro do contato.
//
// Coleções (doc 18 §2):
//   oportunidades/{id}  uma aberta por empresa: etapa, prioridade, próximo passo, datas de contato
//   planos/{id}         estratégia de abordagem, com a proposta e as evidências (refs E1...) usadas
//   mensagens/{id}      uma versão de mensagem; as versões de uma linha têm o mesmo threadId
//   aprovacoes/{id}     aprovação de uso: hash do conteúdo, versões conferidas, validade, uso
//   interacoes/{id}     contato feito, resposta recebida (com a leitura do Claude) e notas
//   tarefas/{id}        follow-ups;   etapas/{id}  histórico de etapas
//   supressoes/{id}     "Não contatar" (opt-out, recusa, pedido de titular, manual)
//   estrategia/assinatura (+ versoes)  quem assina os e-mails
import { record } from '../lib/audit.js';
import { hostOf, list, newId, nowIso, str, todayLocal } from '../lib/dom.js';
import { runClaude } from '../lib/engine.js';
import { FormError, brlToCents, parseWith } from '../lib/forms.js';
import { bus, companyById, dbMessage, store, withRetry } from '../lib/store.js';
import * as abordagem from '../prompts/abordagem-v1.js';
import * as abordagemV2 from '../prompts/abordagem-v2.js';
import * as mensagem from '../prompts/mensagem-v1.js';
import * as resposta from '../prompts/resposta-v1.js';
import {
  APPROACH_DEPTH_LABELS,
  APPROACH_STYLE_LABELS,
  APPROVAL_PROBLEM_LABELS,
  APPROVAL_VALIDITY_DAYS,
  BASIS_LABELS,
  COMMERCIAL_PROFILES,
  DEFAULT_COMMERCIAL_PROFILE_ID,
  DEMAND_CLASS_LABELS,
  HYPOTHESIS_OUTCOME_LABELS,
  INTERLOCUTOR_FUNCTION_LABELS,
  LOSS_REASON_GROUP,
  LOSS_REASON_LABELS,
  LossReason,
  NO_BASIS_BLOCKER,
  OPPORTUNITY_STAGES,
  OPPORTUNITY_STAGE_LABELS,
  OUTSIDE_CAPABILITY_LABELS,
  PROSPECT_DECISION_LABELS,
  SUPPRESSION_REASON_LABELS,
  SenderIdentityContent,
  THESIS_RECOMMENDATION_LABELS,
  angleOf,
  angleScope,
  approachGate,
  approvalProblems,
  assessApproachBasis,
  assessProposalCoherence,
  attentionItems,
  buildProposal,
  channelIssues,
  commercialProfileById,
  confidenceBand,
  contactState,
  detectStopRequest,
  emailIdentityFrom,
  isClosedStage,
  lossReasonIssues,
  messageIssues,
  messagePayload,
  persuasionIssues,
  profileFamilies,
  recommendProposal,
  renderEmail,
  replyOwnText,
  sameContent,
  stageAdvanceIssues,
  stageTransition,
  suggestStage,
  withContactFooter,
  withoutContactFooter,
} from '../vendor/dominio.js';
import {
  approachGateWithoutOffer,
  clearanceFor,
  contactPolicy,
  offerById,
  readiness,
  snapshot,
  voiceGuide,
} from './strategy.js';
import { brandValidUntil, latestBrand } from './brand.js';

const DAY = 24 * 60 * 60 * 1000;
const APPROVAL_MS = APPROVAL_VALIDITY_DAYS * DAY;
/** Resposta recebida fica guardada por 1 ano (docs/12 §6); a exclusão automática é KI-252. */
const RETENTION_DAYS = 365;
/** Registro com data no futuro: tolerância de relógio. */
const FUTURE_TOLERANCE_MS = 10 * 60 * 1000;
/** Evidências do dossiê valem para a abordagem por 180 dias depois da investigação. */
const CLAIM_VALID_DAYS = 180;
const MAX_CLAIMS = 40;
// Achados da auditoria da marca: até 15 critérios mais o posicionamento (esquema marca/v1).
const MAX_BRAND_CLAIMS = 16;
const MAX_GAPS = 8;
const MAX_CASES = 6;
const AI_TIMEOUT_MS = 6 * 60 * 1000;

export const STAGE_ORDER = OPPORTUNITY_STAGES;
export const OPEN_STAGES = OPPORTUNITY_STAGES.filter((s) => !isClosedStage(s));
export const TASK_STATUS_LABELS = { open: 'Aberto', done: 'Feito', cancelled: 'Cancelado' };
export const MESSAGE_STATUS = {
  draft: { label: 'Rascunho', tone: 'warning' },
  approved: { label: 'Aprovada', tone: 'success' },
  discarded: { label: 'Descartada', tone: '' },
  superseded: { label: 'Versão anterior', tone: '' },
};
export const CHOICES = ['principal', 'alternative_1', 'alternative_2'];
export const CHOICE_LABELS = {
  principal: 'Ângulo principal',
  alternative_1: 'Alternativa 1',
  alternative_2: 'Alternativa 2',
};
export const MODE_LABELS = {
  recommended: 'Seguir a recomendação',
  custom: 'Ajustar as frentes',
  conversation: 'Só abrir uma conversa (sem oferta)',
};
/** Tipos que abrem o contato e os que seguem a conversa. */
export const OPENING_KINDS = ['initial_email', 'short_message'];
export const FOLLOWING_KINDS = [
  'follow_up',
  'reply',
  'meeting_invite',
  'objection_reply',
  'reengagement',
  'presentation',
];
/** Canais em que existe mensagem escrita (os outros só registram contato). */
export const TEXT_CHANNELS = ['email', 'linkedin_manual', 'whatsapp_optin'];

const R = () => store.rel;
const db = () => store.db;

// ---------------------------------------------------------------------------------------------
// Leitura
// ---------------------------------------------------------------------------------------------

const byDesc = (key) => (a, b) => String(b[key] || '').localeCompare(String(a[key] || ''));
const byAsc = (key) => (a, b) => String(a[key] || '').localeCompare(String(b[key] || ''));

export const opportunityById = (id) => R().opportunities.find((o) => o.id === id) || null;
export const openOpportunityFor = (companyId) =>
  R().opportunities.find((o) => o.companyId === companyId && !o.closedAt) || null;
export const opportunitiesOf = (companyId) =>
  R()
    .opportunities.filter((o) => o.companyId === companyId)
    .sort(byDesc('createdAt'));
export const messageById = (id) => R().messages.find((m) => m.id === id) || null;
export const approvalById = (id) => R().approvals.find((a) => a.id === id) || null;
export const interactionById = (id) => R().interactions.find((i) => i.id === id) || null;
export const taskById = (id) => R().tasks.find((t) => t.id === id) || null;
export const planById = (id) => R().plans.find((p) => p.id === id) || null;

export const plansOf = (oppId) =>
  R()
    .plans.filter((p) => p.opportunityId === oppId)
    .sort(byDesc('createdAt'));
/** Estratégia em vigor: a mais recente não descartada. */
export const planFor = (oppId) => plansOf(oppId).find((p) => p.status !== 'discarded') || null;

export const interactionsOf = (oppId) =>
  R()
    .interactions.filter((i) => i.opportunityId === oppId)
    .sort(byAsc('occurredAt'));
export const tasksOf = (oppId) =>
  R()
    .tasks.filter((t) => t.opportunityId === oppId)
    .sort(byAsc('dueAt'));
export const stagesOf = (oppId) =>
  R()
    .stages.filter((s) => s.opportunityId === oppId)
    .sort(byDesc('at'));

/** Site do registro de "Não contatar" sem www, para comparar com o da empresa. */
const suppressedHost = (s) =>
  String(s?.domain || '')
    .trim()
    .toLowerCase()
    .replace(/^www\./, '')
    .replace(/\.$/, '');

/**
 * Registros de "Não contatar" da empresa: os dela e os do mesmo site (o opt-out importado de uma
 * empresa que não veio junto fica pelo site, e vale quando ela for cadastrada aqui).
 */
const suppressionMatches = (companyId) => {
  const host = hostOf(companyById(companyId)?.website || '');
  return (s) => s.companyId === companyId || Boolean(host && suppressedHost(s) === host);
};
export const suppressionsOf = (companyId) =>
  R().suppressions.filter(suppressionMatches(companyId)).sort(byDesc('createdAt'));
export const activeSuppression = (companyId) => {
  const matches = suppressionMatches(companyId);
  return R().suppressions.find((s) => !s.liftedAt && matches(s)) || null;
};
/** "Não contatar" ativo para um site (empresa que ainda não está cadastrada aqui). */
export const activeSuppressionForHost = (host) => {
  const clean = String(host || '')
    .toLowerCase()
    .replace(/^www\./, '');
  return (
    (clean && R().suppressions.find((s) => !s.liftedAt && suppressedHost(s) === clean)) || null
  );
};
/** Pedido com base na lei (exclusão, oposição): o app não retira. */
export const LOCKED_SUPPRESSION_REASONS = ['legal_request'];

/** Versões de uma linha de mensagem, da mais nova para a mais antiga. */
export const versionsOf = (threadId) =>
  R()
    .messages.filter((m) => m.threadId === threadId)
    .sort((a, b) => b.version - a.version);
export const latestOf = (message) => versionsOf(message.threadId)[0] || message;
export const isLatest = (message) => latestOf(message).id === message.id;

/** Linhas de mensagem de uma oportunidade (a versão mais nova de cada), mais recentes primeiro. */
export function threadsOf(oppId) {
  const heads = new Map();
  for (const m of R().messages) {
    if (m.opportunityId !== oppId) continue;
    const head = heads.get(m.threadId);
    if (!head || m.version > head.version) heads.set(m.threadId, m);
  }
  return [...heads.values()].sort(byDesc('createdAt'));
}

/** A versão mais nova de cada linha, em todo o app. */
export function latestMessages() {
  const heads = new Map();
  for (const m of R().messages) {
    const head = heads.get(m.threadId);
    if (!head || m.version > head.version) heads.set(m.threadId, m);
  }
  return [...heads.values()];
}

export const messageStatus = (message) => (isLatest(message) ? message.status : 'superseded');

export const contactStateOf = (oppId) => contactState(interactionsOf(oppId));

const policyContent = () => contactPolicy()?.content || null;
export const footerPolicy = () => {
  const p = policyContent();
  return { optOutText: p?.optOutText ?? null, privacyContact: p?.privacyContact ?? null };
};
export const agencyName = () => policyContent()?.agencyName ?? null;

export const senderIdentity = () =>
  store.strategy.settings.find((d) => d.id === 'assinatura')?.current || null;

/** Barreira de conformidade da oportunidade (oferta da Estratégia ou sem oferta). */
export const clearanceOf = (opp) => clearanceFor({ offerId: opp?.offerId ?? null });
export const gateOf = (offerId) =>
  offerId ? readiness({ offerId }).approach : approachGateWithoutOffer();

// ---------------------------------------------------------------------------------------------
// Conteúdo e aprovação
// ---------------------------------------------------------------------------------------------

async function sha256(text) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Hash do conteúdo exato (canal, assunto, texto), o mesmo cálculo do Prospector. */
export const payloadHashOf = (m) =>
  sha256(messagePayload({ channel: m.channel, subject: m.subject || null, body: m.body }));

const usedApproval = (approvalId) =>
  Boolean(approvalId) &&
  (Boolean(approvalById(approvalId)?.usedAt) ||
    R().interactions.some((i) => i.direction === 'outbound' && i.approvalId === approvalId));

/** Por que esta versão não pode ser usada agora (vazio = pode). Confere tudo na hora. */
export async function messageProblems(message, now = new Date()) {
  const approval = message.approvalId ? approvalById(message.approvalId) : null;
  const opp = opportunityById(message.opportunityId);
  return approvalProblems({
    message: {
      status: message.status,
      payloadHash: message.payloadHash || '',
      approvalId: message.approvalId || null,
    },
    isLatestVersion: isLatest(message),
    approval: approval
      ? {
          id: approval.id,
          status: approval.status,
          payloadHash: approval.payloadHash,
          expiresAt: approval.expiresAt,
        }
      : null,
    currentHash: await payloadHashOf(message),
    suppressed: Boolean(opp && activeSuppression(opp.companyId)),
    complianceReady: Boolean(opp && clearanceOf(opp)),
    used: usedApproval(approval?.id),
    now,
  }).concat(opp && contactHoldOf(opp.companyId) ? [holdText(contactHoldOf(opp.companyId))] : []);
}

/**
 * Persuasão antiética no texto (Parte 13): avisos para quem aprova, que não impedem a aprovação.
 * "Como conversamos" só vale quando a empresa já respondeu (resposta registrada).
 */
export function persuasionOf(message) {
  const replied =
    Boolean(message.opportunityId) &&
    interactionsOf(message.opportunityId).some(
      (i) => i.direction === 'inbound' && i.analysis?.classification !== 'out_of_office',
    );
  return persuasionIssues(
    `${message.subject || ''}
${message.body || ''}`,
    {
      priorRelationship: replied,
    },
  );
}

export const problemTexts = (problems) => problems.map((p) => APPROVAL_PROBLEM_LABELS[p] || p);

/** Conferência antes de aprovar, pelo estado do contato registrado (mesma do Prospector). */
export function issuesOf(message) {
  const p = policyContent();
  return messageIssues({
    channel: message.channel,
    subject: message.subject || null,
    body: message.body,
    agencyName: p?.agencyName ?? null,
    optOutText: p?.optOutText ?? null,
    privacyContact: p?.privacyContact ?? null,
    ...contactStateOf(message.opportunityId),
  });
}

// ---------------------------------------------------------------------------------------------
// Dossiê → evidências e tese (o motor de propostas do Prospector por cima do dossiê do Claude)
// ---------------------------------------------------------------------------------------------

const TOPIC_DOMAINS = {
  identidade: 'firmographic',
  acontecimento: 'signal',
  produto: 'positioning',
  publico: 'positioning',
  marca: 'visual',
  comunicacao: 'positioning',
  site: 'digital_presence',
  operacao: 'firmographic',
  pessoas: 'contact',
  mercado: 'competitive',
  outro: 'firmographic',
};
const RECOMMENDATION = {
  vale_abordar: 'approach',
  falta_informacao: 'deepen_research',
  nao_priorizar: 'deprioritize',
};
export const KIND_WORDS = { fact: 'fato', inference: 'inferência', hypothesis: 'hipótese' };
const BAND_WORDS = { high: 'alta', medium: 'média', low: 'baixa' };

/** Investigação concluída mais recente da empresa (ou null). */
export async function latestDossier(companyId) {
  const snap = await db()
    .collection(`empresas/${companyId}/analises`)
    .orderBy('createdAt', 'desc')
    .limit(30)
    .get();
  const done = snap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .filter((a) => a.status === 'done' && a.result);
  const analysis = done[0] || null;
  // Investigação sem o dossiê estratégico não apaga um "não prospectar" anterior.
  if (analysis && !analysis.result.strategic) {
    const prior = done.find((a) => a.result.strategic);
    if (prior) analysis.priorStrategic = { analysisId: prior.id, dossier: prior.result.strategic };
  }
  // A auditoria visual da marca (A8) vai junto: os achados viram claims e o diagnóstico da base.
  if (analysis) analysis.brand = await latestBrand(companyId).catch(() => null);
  return analysis;
}

/**
 * Evidências do dossiê como claims do Prospector (refs E1, E2...): acontecimento com a página
 * aberta é fato (0,9; 0,75 sem trecho), sem ela é hipótese; as demais usam o tipo e a confiança
 * conferidos na investigação. Valem por 180 dias.
 */
export function claimsOf(analysis) {
  const r = analysis?.result;
  if (!r) return [];
  const at = Date.parse(analysis.finishedAt || analysis.createdAt) || Date.now();
  const validUntil = new Date(at + CLAIM_VALID_DAYS * DAY).toISOString();
  const out = [];
  const push = (claim, max = MAX_CLAIMS) => {
    if (out.length < max)
      out.push({ id: `E${out.length + 1}`, status: 'active', validUntil, ...claim });
  };
  for (const e of r.events || []) {
    const opened = e.check === 'opened';
    push({
      domain: 'signal',
      epistemicType: opened ? 'fact' : 'hypothesis',
      confidence: opened ? (e.quote ? 0.9 : 0.75) : 0.3,
      statement: [e.title, e.summary].filter(Boolean).join(': '),
      source: e.publisher || hostOf(e.sourceUrl) || 'leitura do Prospector',
      sourceUrl: e.sourceUrl || '',
      date: e.date || '',
    });
  }
  for (const e of r.evidence || []) {
    push({
      domain: TOPIC_DOMAINS[e.topic] || 'firmographic',
      epistemicType: e.shownKind || e.kind || 'hypothesis',
      confidence: Number(e.confidence) || 0.3,
      statement: e.statement,
      source: e.sourceUrl ? hostOf(e.sourceUrl) : 'leitura do Prospector',
      sourceUrl: e.sourceUrl || '',
      // Data de publicação só de página que a investigação abriu.
      date: e.check === 'opened' && e.published ? e.published : '',
      // Id da evidência na investigação (analise/v2), que o dossiê estratégico cita.
      ...(e.id ? { analysisRef: e.id } : {}),
    });
  }
  // Achados da auditoria visual (A8) no fim, com espaço próprio além do limite do dossiê: uma
  // auditoria nova não muda a numeração das evidências do dossiê, que planos e mensagens citam.
  const brand = analysis.brand?.status === 'done' ? analysis.brand : null;
  if (brand) {
    const max = out.length + MAX_BRAND_CLAIMS;
    // Inferências sobre as capturas, com a confiança calculada pelo app.
    const until = brandValidUntil(brand);
    const date = String(brand.finishedAt || '').slice(0, 10);
    const sourceUrl = brand.finalUrl || brand.url || '';
    for (const f of brand.findings || [])
      push(
        {
          domain: 'visual',
          epistemicType: 'inference',
          confidence: Number(f.confidence) || 0.3,
          statement: `${f.label}: ${f.observation}`,
          source: 'auditoria visual da marca (capturas do site)',
          sourceUrl,
          date,
          validUntil: until,
          brandFinding: f.id,
        },
        max,
      );
    if (brand.positioning)
      push(
        {
          domain: 'visual',
          epistemicType: 'inference',
          confidence: Number(brand.positioning.confidence) || 0.3,
          statement: `Posicionamento visual: ${brand.positioning.statement}`,
          source: 'auditoria visual da marca (capturas do site)',
          sourceUrl,
          date,
          validUntil: until,
        },
        max,
      );
  }
  return out;
}

function angleFrom(profile, src, base, claimIds) {
  const solution = profile.solutions.find((s) => s.id === src.solutionId) || null;
  const services = solution
    ? solution.serviceIds.map((id) => profile.services.find((s) => s.id === id)?.name)
    : [];
  const title = str(src.title, 160) || solution?.name || 'Ângulo sem título';
  return {
    problemId: solution?.problemIds?.[0] || profile.problems[0]?.id || 'nao-definido',
    solutionId: solution?.id || null,
    title,
    context: str(src.context, 600),
    problem: str(src.problem, 400),
    offer: services.filter(Boolean).length ? services.filter(Boolean).slice(0, 8) : [title],
    why: str(src.why, 600),
    whyNow: str(base.whyNow, 400),
    approachRole: str(base.whoToTalk, 160),
    openingTopic: str(base.openingTopic, 300),
    signals: [],
    claimIds,
  };
}

/**
 * Tese do dossiê no formato do motor de propostas, para um perfil e o ângulo escolhido. O dossiê
 * não liga cada evidência a um ângulo: o ângulo escolhido leva as evidências citáveis; os outros
 * ficam sem nenhuma, para o motor não combinar frentes que ninguém escolheu.
 */
export function thesisFor(analysis, profileId, choice, citableIds) {
  const t = analysis?.result?.thesis;
  const profile = commercialProfileById(profileId);
  if (!t || !profile || t.profileId !== profileId) return null;
  const main = t.mainAngle || {};
  const hasPrincipal = Boolean(main.title || (t.solutionId && t.solutionId !== 'nenhuma'));
  return {
    recommendation: RECOMMENDATION[t.verdict] || 'deepen_research',
    recommendationReason: str(t.headline, 300) || 'Sem motivo registrado na investigação.',
    principal: hasPrincipal
      ? angleFrom(
          profile,
          {
            title: main.title,
            context: main.context,
            problem: main.problem,
            solutionId: t.solutionId,
            why: t.headline,
          },
          t,
          [...citableIds],
        )
      : null,
    alternatives: (t.alternatives || [])
      .slice(0, 2)
      .map((a, i) =>
        angleFrom(
          profile,
          { title: a.title, context: a.why, problem: '', solutionId: a.solutionId, why: a.why },
          t,
          choice === `alternative_${i + 1}` ? [...citableIds] : [],
        ),
      ),
    toConfirm: list(t.toConfirm, 8),
    doNotOffer: list(t.doNotOffer, 8),
  };
}

/**
 * Diagnóstico de marca para a base da abordagem: a auditoria visual concluída (A8). Completo com as
 * duas capturas e achados em pelo menos metade da rubrica; senão parcial. Sem auditoria, null.
 */
export function brandDiagnosis(brand, claims) {
  if (brand?.status !== 'done') return null;
  const findings = claims.filter((c) => c.brandFinding).map((c) => ({ claimIds: [c.id] }));
  const rubricSize = Array.isArray(brand.rubric) ? brand.rubric.length : 0;
  const complete =
    !brand.captures?.mobile?.failure &&
    (brand.findings || []).length >= Math.max(1, Math.ceil(rubricSize / 2));
  return { status: complete ? 'complete' : 'partial', findings };
}

function basisOf(analysis, company, claims = claimsOf(analysis)) {
  const t = analysis?.result?.thesis;
  const solution = t?.solutionId && t.solutionId !== 'nenhuma' ? { id: t.solutionId } : null;
  return assessApproachBasis({
    claims,
    insights: {
      diagnosis: brandDiagnosis(analysis?.brand, claims),
      recommendedService: solution,
      qualification: null,
    },
    hasDomain: Boolean(company?.website),
    now: new Date(),
  });
}

/**
 * O que o dossiê estratégico permite na abordagem: o da investigação mais recente ou, quando ela
 * veio sem dossiê, o bloqueio de uma anterior (uma investigação incompleta não libera o contato).
 */
export function strategicRoute(analysis) {
  const dossier = analysis?.result?.strategic || null;
  if (dossier) return { dossier, gate: approachGate(dossier), prior: false };
  const prior = analysis?.priorStrategic;
  if (!prior) return null;
  const gate = approachGate(prior.dossier);
  if (gate.allowed) return null;
  return {
    dossier: prior.dossier,
    gate: {
      ...gate,
      message: `A última investigação veio sem o dossiê estratégico; vale a anterior. ${gate.message}`,
    },
    prior: true,
  };
}

/** Última oportunidade perdida por recusa ou restrição, para avisar antes de abordar de novo. */
export function priorRefusalOf(companyId) {
  const lost = opportunitiesOf(companyId)
    .filter((o) => o.stage === 'lost' && o.lossCode)
    .filter((o) => ['rejection', 'restriction'].includes(LOSS_REASON_GROUP[o.lossCode]))
    .sort(byDesc('closedAt'))[0];
  return lost
    ? { code: lost.lossCode, label: LOSS_REASON_LABELS[lost.lossCode], at: lost.closedAt || '' }
    : null;
}

/**
 * O que dá para propor a esta empresa, por perfil: ângulos da tese com a recomendação, as frentes
 * do catálogo e a barreira de coerência (o formato de `proposalBlockers`).
 */
export function approachOptions(analysis, company) {
  const claims = claimsOf(analysis);
  const basis = basisOf(analysis, company, claims);
  const citable = new Set(basis.usableClaimIds);
  const conversationAllowed = basis.basis !== 'insufficient';
  const thesisProfile = analysis?.result?.thesis?.profileId;
  const profiles = COMMERCIAL_PROFILES.filter(
    (p) => p.id === DEFAULT_COMMERCIAL_PROFILE_ID || p.id === thesisProfile,
  );
  return {
    claims,
    basis,
    conversationAllowed,
    // Investigação com dossiê estratégico (analise/v2): o que ele permite e com que profundidade.
    strategic: strategicRoute(analysis),
    hold: company ? contactHoldOf(company.id) : null,
    priorRefusal: company ? priorRefusalOf(company.id) : null,
    profiles: profiles.map((profile) => {
      const thesis = thesisFor(analysis, profile.id, 'principal', basis.usableClaimIds);
      const angles = CHOICES.flatMap((choice) => {
        const t = thesisFor(analysis, profile.id, choice, basis.usableClaimIds);
        const angle = angleOf(t, choice);
        const recommendation = angle ? recommendProposal(profile, t, choice) : null;
        if (!angle || !recommendation) return [];
        return [
          {
            choice,
            title: angle.title,
            context: angle.context,
            evidenceCount: angle.claimIds.length,
            recommendation,
            connectedFamilies: [...angleScope(profile, angle).connectedFamilyCodes],
            blockers: assessProposalCoherence({
              profile,
              thesis: t,
              choice,
              mode: 'recommended',
              families: [],
              citableClaimIds: citable,
            }),
          },
        ];
      });
      return {
        profile,
        thesis,
        angles,
        conversationAllowed,
        families: profileFamilies(profile),
        serviceBlockers: angles.length
          ? []
          : assessProposalCoherence({
              profile,
              thesis,
              choice: null,
              mode: 'recommended',
              families: [],
              citableClaimIds: citable,
            }),
      };
    }),
  };
}

// ---------------------------------------------------------------------------------------------
// DADOS para o Claude (só o necessário; refs E1.../K1... para ligar frases a evidências e cases)
// ---------------------------------------------------------------------------------------------

/** Cases que podem ir para a mensagem: públicos, com consentimento, ativos; demo só para demo. */
export function citableCases(offerId, demoCompany) {
  return snapshot()
    .proofAssets.filter(
      (c) =>
        c.publicOk &&
        c.consentRef &&
        !c.archivedAt &&
        (!c.isDemo || demoCompany) &&
        (c.offerId === null || c.offerId === offerId),
    )
    .slice(0, MAX_CASES)
    .map((c, i) => ({
      ref: `K${i + 1}`,
      id: c.id,
      title: c.title,
      segment: c.segment,
      summary: c.summary,
      results: c.results,
    }));
}

const casesForAi = (cases) =>
  cases.map((c) => ({
    ref: c.ref,
    titulo: c.title,
    segmento: c.segment,
    resumo: c.summary,
    resultados: c.results,
  }));

const evidenceForAi = (claims) =>
  claims.map((c) => ({
    ref: c.id,
    tipo: KIND_WORDS[c.epistemicType] || c.epistemicType,
    confianca: BAND_WORDS[confidenceBand(c.confidence)] || 'baixa',
    fonte: c.source,
    data: c.date || null,
    texto: c.statement,
  }));

const profileForAi = (profile) =>
  profile
    ? {
        nome: profile.name,
        tipo: profile.kind === 'product' ? 'produto' : 'serviços',
        descricao: profile.description,
        posicionamento: profile.positioning,
        proposta_de_valor: profile.valueProposition,
        linguagem: profile.language,
        restricoes: profile.restrictions,
      }
    : null;

const proposalForAi = (proposal) =>
  proposal
    ? {
        modo: { recommended: 'recomendado', custom: 'ajustado', conversation: 'conversa' }[
          proposal.mode
        ],
        titulo: proposal.title,
        frentes: proposal.families.map((f) => f.name),
        servicos: proposal.services,
        justificativa: proposal.rationale,
        objetivo: proposal.objective,
        observacao: proposal.note,
      }
    : null;

const companyForAi = (company, analysis) => ({
  nome: company.name,
  site: company.website || null,
  cidade: company.city || analysis?.result?.company?.city || null,
  setor: analysis?.result?.company?.sector || company.sector || null,
  o_que_faz: analysis?.result?.company?.summary || analysis?.result?.company?.description || null,
});

const offerForAi = (offer) => {
  const c = offer?.current?.content;
  return c
    ? {
        nome: c.name,
        descricao: c.description,
        problemas: c.problems,
        entregas: c.deliverables,
        propostas_de_valor: c.valueProps,
      }
    : null;
};

function thesisForAi(thesis, choice) {
  const angle = angleOf(thesis, choice);
  if (!thesis || !angle) return null;
  return {
    angulo: angle.title,
    contexto: angle.context,
    problema: angle.problem,
    por_que_agora: angle.whyNow,
    perfil_a_abordar: angle.approachRole,
    assunto_de_abertura: angle.openingTopic,
    nao_oferecer: thesis.doNotOffer,
    confirmar_antes: thesis.toConfirm,
    recomendacao: THESIS_RECOMMENDATION_LABELS[thesis.recommendation],
  };
}

/**
 * Estratégia do dossiê (analise/v2) para o abordagem/v2, decidida pelas regras do domínio. As refs
 * da hipótese principal passam das evidências da investigação (E1...) para as da abordagem.
 */
function strategicForAi(s, claims, gate) {
  const q = s.qualification;
  const a = s.approach;
  // Ids da investigação (E1… do dossiê) para os desta abordagem (E1… de claimsOf).
  const refOf = new Map(claims.filter((c) => c.analysisRef).map((c) => [c.analysisRef, c.id]));
  const principal = gate.exploratory
    ? null
    : s.hypotheses.find((x) => x.id === s.principalId) || null;
  // Texto escrito pelo modelo a partir da web vai numa linha só (sem blocos que imitem o pedido).
  const line = (text) => (text ? String(text).replace(/\s+/g, ' ').trim() : null);
  return {
    // Valores decididos pelas regras do app (fixos, sem texto do modelo).
    decidido_pelo_sistema: {
      decisao: PROSPECT_DECISION_LABELS[q.decision],
      exploratoria: gate.exploratory,
      profundidade: `${gate.depth} — ${APPROACH_DEPTH_LABELS[gate.depth]}`,
      objetivo: CONTACT_GOAL_FOR_AI[gate.objective] || CONTACT_GOAL_FOR_AI.conversation,
      estilo: APPROACH_STYLE_LABELS[gate.style || 'exploratory'],
      densidade: a.density === 'contextual' ? 'contextual' : 'curta',
      interlocutor: INTERLOCUTOR_FUNCTION_LABELS[a.interlocutor],
      demanda: DEMAND_CLASS_LABELS[q.demand],
      hipotese_principal: principal
        ? {
            problema: line(principal.problem),
            observacao: line(principal.observation),
            base: BASIS_LABELS[principal.basis],
            desfecho: HYPOTHESIS_OUTCOME_LABELS[principal.outcome],
            refs: principal.evidence.map((id) => refOf.get(id)).filter(Boolean),
          }
        : null,
      fora_da_capacidade: q.outsideCapability
        ? OUTSIDE_CAPABILITY_LABELS[q.outsideCapability.route]
        : null,
    },
    // Texto que a investigação escreveu a partir de páginas da web: dado, nunca evidência.
    leitura_da_analise: {
      motivo_da_decisao: line(q.reason),
      motivo_da_profundidade: line(gate.exploratory ? gate.message : a.depthReason),
      argumento: gate.exploratory ? null : line(a.argument),
      dizer: gate.exploratory ? [] : a.share.map(line),
      guardar: a.reserve.map(line),
      motivo_da_demanda: line(q.demandReason),
      fora_da_capacidade: q.outsideCapability ? line(q.outsideCapability.reason) : null,
    },
  };
}

/** Objetivo do primeiro contato no texto do prompt (o mesmo que o app grava no plano). */
const CONTACT_GOAL_FOR_AI = {
  introduction: 'Apresentar a agência, sem pedir conversa (objective: introduction)',
  conversation: 'Abrir conversa com uma pergunta (objective: conversation)',
  meeting: 'Propor uma conversa curta, sem dia nem horário (objective: meeting)',
};

// ---------------------------------------------------------------------------------------------
// Execução com o Claude (uma por vez; o resultado é gravado só se vier válido)
// ---------------------------------------------------------------------------------------------

/** Tarefa de conversas em andamento: abordagem, mensagem ou leitura de resposta. */
export const activeRelationship = {
  kind: null,
  companyId: null,
  opportunityId: null,
  handle: null,
};

function startRun(kind, ctx, params, finish) {
  const handle = runClaude({ ...params, tools: [], timeoutMs: AI_TIMEOUT_MS, context: ctx });
  Object.assign(activeRelationship, { kind, ...ctx, handle });
  bus.emit('relationship-run', { kind, ...ctx, running: true });
  handle.promise.then(async (outcome) => {
    let result = null;
    try {
      result = await finish(outcome);
    } catch (error) {
      bus.emit('notice', error?.message || dbMessage(error));
    }
    Object.assign(activeRelationship, {
      kind: null,
      companyId: null,
      opportunityId: null,
      handle: null,
    });
    bus.emit('relationship-run', { kind, ...ctx, running: false, ...(result || {}) });
  });
  return handle;
}

export const cancelRelationshipRun = () => activeRelationship.handle?.cancel();

function failureText(outcome, what) {
  if (outcome.status === 'canceled') return `${what}: tarefa cancelada por você.`;
  return `${what}: ${outcome.error || 'o Claude Code devolveu um resultado fora do formato. Tente de novo.'}`;
}

const aiMeta = (outcome, promptVersion) => ({
  promptVersion,
  model: outcome.model || store.config.model || 'padrão da conta',
  usage: outcome.usage || null,
});

// ---------------------------------------------------------------------------------------------
// Oportunidades
// ---------------------------------------------------------------------------------------------

const before = (stage, target) => {
  const at = OPEN_STAGES.indexOf(stage);
  return at !== -1 && at < OPEN_STAGES.indexOf(target);
};

async function writeStage(opp, from, to, reason = '') {
  const id = newId();
  await withRetry(() =>
    db()
      .doc(`etapas/${id}`)
      .set({
        opportunityId: opp.id,
        companyId: opp.companyId,
        from: from || null,
        to,
        reason: str(reason, 300),
        at: nowIso(),
      }),
  );
}

async function patchOpportunity(opp, patch) {
  const body = { ...patch, updatedAt: nowIso() };
  await withRetry(() => db().doc(`oportunidades/${opp.id}`).update(body));
  Object.assign(opp, body);
  return opp;
}

/** Uma oportunidade aberta por empresa: devolve a que existe ou cria. */
async function ensureOpportunity(
  company,
  { stage = 'identified', offerId = null, source = 'company' },
) {
  const existing = openOpportunityFor(company.id);
  if (existing) {
    const patch = {};
    if (offerId && existing.offerId !== offerId) patch.offerId = offerId;
    if (before(existing.stage, stage)) patch.stage = stage;
    if (Object.keys(patch).length) {
      const from = existing.stage;
      await patchOpportunity(existing, patch);
      if (patch.stage) await writeStage(existing, from, patch.stage, 'Abordagem preparada.');
    }
    return existing;
  }
  const at = nowIso();
  const opp = {
    id: newId(),
    companyId: company.id,
    companyName: company.name,
    stage,
    priority: 'medium',
    offerId,
    proposalTitle: '',
    nextAction: '',
    nextActionDueAt: null,
    valueEstimateCents: null,
    valueBasis: '',
    lostReason: '',
    lastClassification: null,
    source,
    closedAt: null,
    isDemo: Boolean(company.isDemo),
    lastInboundAt: null,
    lastOutboundAt: null,
    lastInteractionAt: null,
    createdAt: at,
    updatedAt: at,
  };
  const { id, ...body } = opp;
  await withRetry(() => db().doc(`oportunidades/${id}`).set(body));
  await writeStage(opp, null, stage, 'Oportunidade aberta.');
  record('oportunidade.aberta', { target: company.name, targetId: id });
  return opp;
}

function requireCompany(companyId) {
  const company = companyById(companyId);
  if (!company) throw new FormError({}, ['Empresa não encontrada. Ela pode ter sido excluída.']);
  return company;
}

function requireOpen(oppId) {
  const opp = opportunityById(oppId);
  if (!opp) throw new FormError({}, ['Oportunidade não encontrada.']);
  if (opp.closedAt)
    throw new FormError({}, ['A oportunidade está encerrada. Reabra-a mudando a etapa.']);
  return opp;
}

function assertNotSuppressed(companyId) {
  const s = activeSuppression(companyId);
  if (s)
    throw new FormError({}, [
      `Esta empresa está em "Não contatar" (${SUPPRESSION_REASON_LABELS[s.reason] || s.reason}). Nada pode ser preparado nem aprovado para ela.`,
    ]);
  const hold = contactHoldOf(companyId);
  if (hold) throw new FormError({}, [holdText(hold)]);
}

// ---------------------------------------------------------------------------------------------
// Contato retido: a investigação achou pedido para não contatar ou restrição legal
// ---------------------------------------------------------------------------------------------

/**
 * Restrição de contato que a última investigação achou (critério absoluto "opt-out" ou
 * "restrição legal" lido no site ou em outra fonte). Segura tudo, como o "Não contatar", até você
 * registrar o "Não contatar" ou liberar o contato por achar que a leitura está errada.
 */
export const contactHoldOf = (companyId) => {
  const hold = companyById(companyId)?.contactHold;
  return hold && !hold.dismissedAt ? hold : null;
};

export const holdText = (hold) =>
  `A investigação achou ${hold.rule === 'opt_out' ? 'um pedido para não ser contatada' : 'uma restrição ao contato'}: ${hold.detail} Nada é preparado nem aprovado até você registrar "Não contatar" ou liberar o contato no dossiê.`;

/** Chamado quando a investigação retém o contato: os follow-ups abertos são cancelados. */
export async function holdContact(companyId) {
  const company = companyById(companyId);
  for (const o of opportunitiesOf(companyId).filter((x) => !x.closedAt))
    await cancelOpenTasks(o.id, 'contact_hold');
  record('contato.retido', {
    actor: 'sistema',
    target: company?.name || '',
    targetId: companyId,
    summary: company?.contactHold?.detail || '',
  });
}

/** Você decide sobre o contato retido: registrar "Não contatar" ou liberar (leitura errada). */
export async function resolveContactHold(companyId, { action, reason = '' }) {
  const company = requireCompany(companyId);
  const hold = contactHoldOf(companyId);
  if (!hold) throw new FormError({}, ['Não há contato retido para esta empresa.']);
  if (action === 'suppress') {
    if (!activeSuppression(companyId))
      await suppressCompany(companyId, {
        reason: hold.rule === 'opt_out' ? 'opt_out' : 'legal_request',
        note: `Achado pela investigação: ${hold.detail}`,
      });
  } else if (action === 'release') {
    if (str(reason, 300).length < 5)
      throw new FormError({ reason: 'Diga por que a leitura da investigação está errada.' });
  } else throw new FormError({}, ['Escolha registrar "Não contatar" ou liberar o contato.']);
  await withRetry(() =>
    db()
      .doc(`empresas/${companyId}`)
      .update({
        contactHold: {
          ...hold,
          dismissedAt: nowIso(),
          resolution: action,
          dismissReason: str(reason, 300),
        },
      }),
  );
  if (action === 'release')
    record('contato.liberado', {
      target: company.name,
      targetId: companyId,
      summary: str(reason, 300),
    });
  return action === 'suppress' ? 'Empresa em "Não contatar".' : 'Contato liberado.';
}

/** Abre uma oportunidade sem preparar a abordagem (etapa "Identificada"). */
export async function openOpportunity(companyId) {
  const company = requireCompany(companyId);
  assertNotSuppressed(companyId);
  const opp = await ensureOpportunity(company, { stage: 'identified' });
  return opp.id;
}

export async function updateOpportunity(oppId, raw) {
  const opp = opportunityById(oppId);
  if (!opp) throw new FormError({}, ['Oportunidade não encontrada.']);
  const fields = {};
  const priority = ['high', 'medium', 'low'].includes(raw.priority) ? raw.priority : opp.priority;
  const nextAction = str(raw.nextAction, 200);
  const dueOn = String(raw.nextActionDueOn || '');
  if (dueOn && !/^\d{4}-\d{2}-\d{2}$/.test(dueOn)) fields.nextActionDueOn = 'Data inválida.';
  let valueEstimateCents = null;
  const valueBasis = str(raw.valueBasis, 300);
  if (String(raw.valueEstimate || '').trim()) {
    valueEstimateCents = brlToCents(raw.valueEstimate);
    if (!Number.isFinite(valueEstimateCents) || valueEstimateCents < 0)
      fields.valueEstimate = 'Valor inválido. Use, por exemplo, 12.000,00.';
    else if (!valueBasis)
      fields.valueBasis = 'Diga de onde vem o valor (por exemplo, orçamento citado pela empresa).';
  }
  if (Object.keys(fields).length) throw new FormError(fields);
  await patchOpportunity(opp, {
    priority,
    nextAction,
    nextActionDueAt: dueOn ? localNoon(dueOn) : null,
    valueEstimateCents,
    valueBasis: valueEstimateCents === null ? '' : valueBasis,
  });
  record('oportunidade.editada', { target: opp.companyName, targetId: opp.id });
  return 'Detalhes salvos.';
}

/** O que foi registrado na oportunidade, para as regras de avanço e de perda (Parte 15). */
export function pipelineFactsOf(oppId) {
  const items = interactionsOf(oppId);
  const at = (direction) =>
    items.filter((i) => i.direction === direction && i.occurredAt).map((i) => i.occurredAt);
  const inboundAs = (...classes) =>
    items
      .filter(
        (i) =>
          i.direction === 'inbound' && i.occurredAt && classes.includes(i.analysis?.classification),
      )
      .map((i) => i.occurredAt);
  return {
    hasPlan: Boolean(planFor(oppId)),
    outboundAt: at('outbound'),
    inboundAt: at('inbound'),
    refusalAt: inboundAs('refusal', 'stop_request'),
    automaticAt: inboundAs('out_of_office'),
  };
}

/** Nome curto do motivo da perda (o detalhe fica só em `lossDetail`, uma vez). */
export const lossLabel = (code) =>
  code === 'other' ? 'Outro motivo' : LOSS_REASON_LABELS[code] || '';

/**
 * Muda a etapa. Avançar pede o fato registrado que a etapa supõe (contato feito, resposta da
 * empresa, estratégia gravada); encerrar como perdida pede um motivo da taxonomia, conferido contra
 * o registrado. Motivo só em texto (Copiloto, versões antigas) vira "outro motivo" com a descrição.
 * Encerrar cancela os follow-ups abertos.
 */
export async function changeStage(oppId, to, { lostReason = '', lossCode = null } = {}) {
  const opp = opportunityById(oppId);
  if (!opp) throw new FormError({}, ['Oportunidade não encontrada.']);
  if (!OPPORTUNITY_STAGES.includes(to)) throw new FormError({ stage: 'Etapa inválida.' });
  const { kind } = stageTransition(opp.stage, to);
  if (kind === 'none') throw new FormError({ stage: 'A oportunidade já está nesta etapa.' });
  const detail = str(lostReason, 300);
  const facts = pipelineFactsOf(opp.id);
  const advance = stageAdvanceIssues(opp.stage, to, facts);
  if (advance.length) throw new FormError({}, advance);
  const code =
    to !== 'lost'
      ? null
      : LossReason.options.includes(lossCode)
        ? lossCode
        : detail
          ? 'other'
          : null;
  if (to === 'lost') {
    const issues = lossReasonIssues(code, detail, facts, new Date());
    if (issues.length) throw new FormError({ lossCode: issues[0] }, issues.slice(1));
  }
  if (kind === 'reopen') assertNotSuppressed(opp.companyId);
  const from = opp.stage;
  const reason = to === 'lost' ? lossLabel(code) : '';
  const patch = {
    stage: to,
    lostReason: reason,
    lossCode: code,
    lossDetail: to === 'lost' ? detail : '',
  };
  if (kind === 'close') patch.closedAt = nowIso();
  if (kind === 'reopen') patch.closedAt = null;
  await patchOpportunity(opp, patch);
  await writeStage(opp, from, to, reason);
  if (kind === 'close') await cancelOpenTasks(opp.id, 'opportunity_closed');
  // Restrição de comunicação é pedido para não contatar: vira "Não contatar" no mesmo passo.
  if (code === 'communication_restriction' && !activeSuppression(opp.companyId))
    await stopContact(
      opp,
      'refused',
      'user',
      `Perdida por restrição de comunicação${detail ? `: ${detail}` : '.'}`,
    );
  record(
    kind === 'close'
      ? 'oportunidade.encerrada'
      : kind === 'reopen'
        ? 'oportunidade.reaberta'
        : 'oportunidade.etapa',
    {
      target: opp.companyName,
      targetId: opp.id,
      summary: `${OPPORTUNITY_STAGE_LABELS[from]} → ${OPPORTUNITY_STAGE_LABELS[to]}`,
    },
  );
  return `Etapa: ${OPPORTUNITY_STAGE_LABELS[to]}.`;
}

/** Sugestão de etapa pelo que foi registrado (só sugere; quem muda é você). */
export function stageSuggestion(oppId) {
  const opp = opportunityById(oppId);
  if (!opp) return null;
  const items = interactionsOf(oppId);
  return suggestStage({
    stage: opp.stage,
    hasOutbound: items.some((i) => i.direction === 'outbound'),
    hasInbound: items.some((i) => i.direction === 'inbound'),
    lastClassification: opp.lastClassification || null,
  });
}

// ---------------------------------------------------------------------------------------------
// Abordagem: estratégia + primeiro rascunho (abordagem/v1)
// ---------------------------------------------------------------------------------------------

/**
 * Confere tudo e começa a preparar a abordagem. Nada é gravado se o Claude falhar: a oportunidade,
 * a estratégia e o rascunho só nascem com um resultado válido.
 */
export async function prepareApproach(companyId, raw) {
  const company = requireCompany(companyId);
  assertNotSuppressed(companyId);
  let mode = ['recommended', 'custom', 'conversation'].includes(raw.mode) ? raw.mode : null;
  if (!mode) throw new FormError({ mode: 'Escolha o que propor.' });
  let conversation = mode === 'conversation';
  let offerId = !conversation && raw.offerId ? raw.offerId : null;
  let offer = offerId ? offerById(offerId) : null;
  if (offerId && !offer) throw new FormError({ offerId: 'Oferta não encontrada.' });
  if (offer && offer.status !== 'active')
    throw new FormError({ offerId: 'Esta oferta não está ativa. Ative-a em Estratégia.' });
  const gate = gateOf(offerId);
  if (!gate.ready) {
    throw new FormError({}, [
      'A conformidade para abordar ainda não está pronta. Falta:',
      ...gate.items.filter((i) => i.blocking && !i.ok).map((i) => `${i.label}: ${i.detail}`),
    ]);
  }
  const clearance = clearanceFor({ offerId });
  if (!clearance) throw new FormError({}, ['A conformidade para abordar não está liberada.']);
  const kind = OPENING_KINDS.includes(raw.kind) ? raw.kind : 'initial_email';
  const tone = ['consultative', 'direct', 'warm', 'formal'].includes(raw.tone)
    ? raw.tone
    : 'consultative';
  const instruction = str(raw.instruction, 800);
  const note = str(raw.note, 400) || null;

  const analysis = await latestDossier(companyId);
  if (!analysis)
    throw new FormError({}, ['Investigue a empresa com o Claude antes de preparar a abordagem.']);
  const claims = claimsOf(analysis);
  const basis = basisOf(analysis, company, claims);
  if (basis.basis === 'insufficient') throw new FormError({}, [NO_BASIS_BLOCKER]);
  // Dossiê estratégico (analise/v2): "não prospectar" bloqueia; as outras decisões sem "prospectar
  // agora" deixam só a abordagem exploratória. Investigações antigas seguem com o abordagem/v1.
  const strategic = strategicRoute(analysis);
  if (strategic && !strategic.gate.allowed) throw new FormError({}, [strategic.gate.message]);
  const dossier = strategic && !strategic.prior ? strategic.dossier : null;
  const route = dossier ? strategic.gate : null;
  // Exploratória: uma observação e uma pergunta, sem oferta nem proposta (modo conversa).
  if (route?.exploratory) {
    mode = 'conversation';
    conversation = true;
    offerId = null;
    offer = null;
  }
  const prompt = dossier ? abordagemV2 : abordagem;
  const profileId = raw.profileId || DEFAULT_COMMERCIAL_PROFILE_ID;
  const profile = commercialProfileById(profileId);
  const allowed = approachOptions(analysis, company).profiles.some(
    (p) => p.profile.id === profileId,
  );
  if (!profile || !allowed) throw new FormError({ profileId: 'Perfil comercial inválido.' });
  const choice = conversation || !raw.choice || raw.choice === 'none' ? null : raw.choice;
  if (choice && !CHOICES.includes(choice)) throw new FormError({ choice: 'Ângulo inválido.' });
  const thesis = thesisFor(analysis, profileId, choice || 'principal', basis.usableClaimIds);
  const families = mode === 'custom' ? list(raw.families, 10) : [];
  const blockers = assessProposalCoherence({
    profile,
    thesis,
    choice,
    mode,
    families,
    citableClaimIds: new Set(basis.usableClaimIds),
  });
  if (blockers.length) throw new FormError({}, blockers);
  const proposal = buildProposal({ profile, thesis, choice, mode, families, note });

  const existing = openOpportunityFor(companyId);
  const state = existing
    ? contactStateOf(existing.id)
    : { firstContact: true, awaitingFirstReply: true, whatsappOptIn: false };
  const cases = citableCases(offerId, Boolean(company.isDemo));
  // Na conversa sem oferta, o ângulo só entra quando a tese recomenda abordar (ADR-0021). Na
  // exploratória não entra tese: o dossiê ainda não sustenta um argumento.
  const thesisUsable =
    !route?.exploratory &&
    (choice || (conversation && thesis?.recommendation === 'approach' && thesis.principal));
  const data = {
    hoje: todayLocal(),
    agencia: agencyName(),
    perfil: profileForAi(profile),
    empresa: companyForAi(company, analysis),
    evidencias: evidenceForAi(claims),
    base: basis.basis === 'sufficient' ? 'suficiente' : 'limitada',
    lacunas: basis.gaps,
    tese: thesisUsable ? thesisForAi(thesis, choice || 'principal') : null,
    proposta: proposalForAi(proposal),
    oferta: offerForAi(offer),
    cases: casesForAi(cases),
    voz: voiceGuide()?.content || null,
    mensagem: { tipo: kind, tom: tone, primeiro_contato: state.firstContact },
    ...(dossier ? { estrategia: strategicForAi(dossier, claims, route) } : {}),
  };
  const ctx = { companyId, opportunityId: existing?.id || null };
  startRun(
    'abordagem',
    ctx,
    {
      task: 'abordagem',
      label: `preparando a abordagem de ${company.name}`,
      promptFile: prompt.PROMPT_FILE,
      systemPrompt: prompt.SYSTEM_PROMPT,
      userPrompt: prompt.buildUserPrompt(data, instruction),
      schema: prompt.SCHEMA,
    },
    (outcome) =>
      finishApproach(outcome, {
        company,
        analysis,
        claims,
        basis,
        proposal,
        clearance,
        cases,
        offer,
        kind,
        tone,
        promptVersion: prompt.PROMPT_VERSION,
        strategic: route
          ? {
              investigationId: analysis.id,
              decision: dossier.qualification.decision,
              exploratory: route.exploratory,
              depth: route.depth,
              objective: route.objective,
              style: route.style,
              interlocutor: dossier.approach.interlocutor,
              reason: route.message,
            }
          : null,
        thesisBasis: thesisUsable
          ? {
              investigationId: analysis.id,
              choice: choice || 'principal',
              title: angleOf(thesis, choice || 'principal')?.title || '',
            }
          : null,
      }),
  );
  record('abordagem.iniciada', {
    target: company.name,
    targetId: companyId,
    summary: proposal.title,
  });
}

/** Só o que o dossiê sustenta: refs desconhecidas saem, e frase sem nenhuma ref válida sai. */
function groundStrategy(strategy, usable, caseRefs, gaps) {
  const evidence = (strategy.evidence || [])
    .map((p) => ({
      statement: str(p.statement, 250),
      refs: list(p.refs, 6).filter((r) => usable.has(r)),
    }))
    .filter((p) => p.statement && p.refs.length);
  return {
    content: {
      ...strategy,
      evidence,
      gaps: [...new Set([...gaps, ...list(strategy.gaps, 6)])].slice(0, MAX_GAPS),
      risks: list(strategy.risks, 5),
      caseRefs: list(strategy.caseRefs, 3).filter((r) => caseRefs.has(r)),
    },
    claimRefs: [...new Set(evidence.flatMap((p) => p.refs))],
  };
}

function channelFor(kind, suggested, state) {
  if (kind === 'initial_email') return 'email';
  return channelIssues(suggested, state).length === 0 ? suggested : 'email';
}

const validApproach = (o) =>
  o &&
  typeof o === 'object' &&
  o.strategy &&
  typeof o.strategy.opportunity === 'string' &&
  o.message &&
  typeof o.message.body === 'string' &&
  o.message.body.trim().length >= 20;

async function finishApproach(outcome, c) {
  const { company } = c;
  if (outcome.status !== 'done' || !validApproach(outcome.output)) {
    const text = failureText(outcome, `Abordagem de ${company.name} não preparada`);
    bus.emit('notice', text);
    record(outcome.status === 'canceled' ? 'abordagem.cancelada' : 'abordagem.falhou', {
      actor: 'sistema',
      target: company.name,
      targetId: company.id,
      summary: outcome.error || '',
    });
    return { error: text };
  }
  // A empresa pode ter entrado em "Não contatar" enquanto o Claude escrevia.
  if (activeSuppression(company.id)) {
    const text = `A empresa ${company.name} entrou em "Não contatar": a abordagem não foi salva.`;
    bus.emit('notice', text);
    return { error: text };
  }
  const out = outcome.output;
  const grounded = groundStrategy(
    out.strategy,
    new Set(c.basis.usableClaimIds),
    new Set(c.cases.map((k) => k.ref)),
    c.basis.gaps,
  );
  const opp = await ensureOpportunity(company, {
    stage: 'approach_ready',
    offerId: c.offer?.id || null,
  });
  await patchOpportunity(opp, { proposalTitle: c.proposal.title });
  const state = contactStateOf(opp.id);
  const channel = channelFor(c.kind, grounded.content.channel, state);
  const meta = aiMeta(outcome, c.promptVersion);
  const planId = newId();
  const evidenceUsed = c.claims.filter((k) => grounded.claimRefs.includes(k.id));
  await withRetry(() =>
    db()
      .doc(`planos/${planId}`)
      .set({
        opportunityId: opp.id,
        companyId: company.id,
        analysisId: c.analysis.id,
        status: 'active',
        basis: c.basis.basis,
        content: {
          ...grounded.content,
          // O objetivo não é do modelo: com dossiê estratégico, é da conferência (approachGate);
          // sem ele, a conversa sem oferta tem o objetivo do modo (ADR-0021).
          ...(c.strategic
            ? { objective: c.strategic.objective }
            : c.proposal.mode === 'conversation'
              ? { objective: 'conversation' }
              : {}),
          channel,
          proposal: c.proposal,
          strategic: c.strategic,
          thesisBasis: c.thesisBasis ? { ...c.thesisBasis, approvedAt: nowIso() } : null,
        },
        claimRefs: grounded.claimRefs,
        evidence: evidenceUsed.map((k) => ({
          ref: k.id,
          statement: str(k.statement, 400),
          kind: k.epistemicType,
          source: k.source,
          sourceUrl: k.sourceUrl,
          date: k.date,
        })),
        cases: c.cases.filter((k) => grounded.content.caseRefs.includes(k.ref)),
        offerId: c.offer?.id || null,
        offerVersionId: c.offer?.current?.id || null,
        clearance: c.clearance,
        isDemo: Boolean(company.isDemo),
        createdAt: nowIso(),
        ...meta,
      }),
  );
  const body = withContactFooter(out.message.body, footerPolicy(), state);
  const messageId = await insertMessage({
    opportunityId: opp.id,
    companyId: company.id,
    planId,
    kind: c.kind,
    channel,
    tone: c.tone,
    subject: channel === 'email' ? str(out.message.subject, 160) || null : null,
    body,
    origin: 'ai',
    claimRefs: grounded.claimRefs,
    isDemo: Boolean(company.isDemo),
    ...meta,
  });
  record('abordagem.preparada', {
    actor: 'claude',
    target: company.name,
    targetId: opp.id,
    summary: c.proposal.title,
  });
  return { opportunityId: opp.id, messageId };
}

export async function discardPlan(planId) {
  const plan = planById(planId);
  if (!plan) throw new FormError({}, ['Estratégia não encontrada.']);
  await withRetry(() =>
    db().doc(`planos/${planId}`).update({ status: 'discarded', discardedAt: nowIso() }),
  );
  record('abordagem.descartada', { targetId: plan.opportunityId });
}

// ---------------------------------------------------------------------------------------------
// Mensagens: versões, escrita à mão, Claude, descarte
// ---------------------------------------------------------------------------------------------

async function insertMessage(fields, { threadId = null, version = 1 } = {}) {
  const id = newId();
  const doc = {
    opportunityId: fields.opportunityId,
    companyId: fields.companyId,
    threadId: threadId || id,
    version,
    kind: fields.kind,
    channel: fields.channel,
    tone: fields.tone || null,
    subject: fields.channel === 'email' ? fields.subject || null : null,
    body: fields.body,
    origin: fields.origin,
    status: 'draft',
    payloadHash: '',
    approvalId: null,
    claimRefs: fields.claimRefs || [],
    planId: fields.planId || null,
    replyToInteractionId: fields.replyToInteractionId || null,
    promptVersion: fields.promptVersion || null,
    model: fields.model || null,
    usage: fields.usage || null,
    isDemo: Boolean(fields.isDemo),
    decidedAt: null,
    createdAt: nowIso(),
  };
  await withRetry(() => db().doc(`mensagens/${id}`).set(doc));
  return id;
}

function cleanText(raw, { firstContact }) {
  const fields = {};
  const subject = str(raw.subject, 160);
  const body = String(raw.body || '')
    .replace(/\r\n/g, '\n')
    .trim()
    .slice(0, 5000);
  if (body.length < 10) fields.body = 'Escreva a mensagem (pelo menos 10 caracteres).';
  if (raw.channel === 'email' && firstContact && !subject)
    fields.subject = 'E-mail de primeiro contato precisa de assunto.';
  if (Object.keys(fields).length) throw new FormError(fields);
  return { subject: raw.channel === 'email' ? subject || null : null, body };
}

/** Mensagem escrita por você (linha nova). O rodapé de opt-out entra quando é preciso. */
export async function writeMessage(oppId, raw) {
  const opp = requireOpen(oppId);
  assertNotSuppressed(opp.companyId);
  const state = contactStateOf(oppId);
  const channel = TEXT_CHANNELS.includes(raw.channel) ? raw.channel : 'email';
  const ci = channelIssues(channel, state);
  if (ci.length) throw new FormError({ channel: ci[0].message });
  const text = cleanText({ ...raw, channel }, state);
  const id = await insertMessage({
    opportunityId: opp.id,
    companyId: opp.companyId,
    kind: [...OPENING_KINDS, ...FOLLOWING_KINDS].includes(raw.kind) ? raw.kind : 'follow_up',
    channel,
    tone: raw.tone || null,
    subject: text.subject,
    body: withContactFooter(text.body, footerPolicy(), state),
    origin: 'manual',
    isDemo: opp.isDemo,
  });
  record('mensagem.escrita', { target: opp.companyName, targetId: opp.id });
  return id;
}

/** Editar cria uma versão nova (a aprovação da anterior deixa de valer: "editada"). */
export async function editMessage(messageId, raw) {
  const m = messageById(messageId);
  if (!m) throw new FormError({}, ['Mensagem não encontrada.']);
  if (!isLatest(m)) throw new FormError({}, ['Edite a versão mais nova desta mensagem.']);
  if (m.status === 'discarded') throw new FormError({}, ['Esta mensagem foi descartada.']);
  const opp = requireOpen(m.opportunityId);
  assertNotSuppressed(opp.companyId);
  const state = contactStateOf(opp.id);
  const text = cleanText({ ...raw, channel: m.channel }, state);
  if (text.body === m.body && (text.subject || null) === (m.subject || null))
    throw new FormError({}, ['Nada mudou no texto: a versão atual continua valendo.']);
  const id = await insertMessage(
    {
      ...m,
      subject: text.subject,
      body: text.body,
      origin: 'manual',
      promptVersion: null,
      model: null,
      usage: null,
    },
    { threadId: m.threadId, version: m.version + 1 },
  );
  record('mensagem.editada', {
    target: opp.companyName,
    targetId: opp.id,
    summary: `v${m.version + 1}${m.status === 'approved' ? ' (a aprovação da anterior deixou de valer)' : ''}`,
  });
  return id;
}

export async function discardMessage(messageId) {
  const m = messageById(messageId);
  if (!m || !isLatest(m)) throw new FormError({}, ['Mensagem não encontrada.']);
  if (m.status === 'discarded') return;
  if (m.status === 'approved' && m.approvalId && !usedApproval(m.approvalId)) {
    await withRetry(() =>
      db()
        .doc(`aprovacoes/${m.approvalId}`)
        .update({ status: 'revoked', revokedAt: nowIso(), revokeReason: 'Mensagem descartada.' }),
    );
  }
  await withRetry(() =>
    db().doc(`mensagens/${m.id}`).update({ status: 'discarded', decidedAt: nowIso() }),
  );
  record('mensagem.descartada', { targetId: m.opportunityId });
}

function historyForAi(oppId) {
  return interactionsOf(oppId)
    .filter((i) => i.direction !== 'note')
    .slice(-12)
    .map((i) => ({
      data: String(i.occurredAt || '').slice(0, 10),
      canal: i.channel,
      direcao: i.direction === 'outbound' ? 'agência → empresa' : 'empresa → agência',
      resumo:
        i.direction === 'inbound'
          ? str(i.analysis?.summary || i.ownText || i.body, 300)
          : str(i.subject || i.body, 200),
    }));
}

/**
 * Mensagem nova ou reescrita pelo Claude (mensagem/v1). `previous` = versão a reescrever (mesma
 * linha); `replyTo` = resposta da empresa a que esta mensagem responde.
 */
async function generateMessage({ opp, kind, tone, channel, instruction, previous, replyTo }) {
  const company = requireCompany(opp.companyId);
  assertNotSuppressed(opp.companyId);
  const state = contactStateOf(opp.id);
  if (channelIssues(channel, state).length) channel = 'email';
  const analysis = await latestDossier(opp.companyId);
  const claims = claimsOf(analysis);
  const plan = planFor(opp.id);
  const proposal = plan?.content?.proposal || null;
  const profile = commercialProfileById(proposal?.profileId || DEFAULT_COMMERCIAL_PROFILE_ID);
  const cases = citableCases(opp.offerId || null, Boolean(company.isDemo));
  const data = {
    hoje: todayLocal(),
    mensagem: { tipo: kind, tom: tone, canal: channel, primeiro_contato: state.firstContact },
    versao_anterior: previous
      ? {
          assunto: previous.subject || '',
          texto: withoutContactFooter(previous.body, footerPolicy()),
        }
      : null,
    resposta_da_empresa: replyTo
      ? {
          texto: str(replyTo.ownText || replyTo.body, 3000),
          leitura: replyTo.analysis
            ? {
                classificacao: replyTo.analysis.classification,
                resumo: replyTo.analysis.summary,
                objecoes: replyTo.analysis.objections,
                prazo_citado: replyTo.analysis.mentionedDeadline,
              }
            : null,
        }
      : null,
    historico: historyForAi(opp.id),
    agencia: agencyName(),
    perfil: profileForAi(profile),
    proposta: proposalForAi(proposal),
    cases: casesForAi(cases),
    voz: voiceGuide()?.content || null,
    empresa: companyForAi(company, analysis),
    evidencias: evidenceForAi(claims),
    estrategia: plan
      ? {
          oportunidade: plan.content.opportunity,
          objetivo: plan.content.objective,
          argumento: plan.content.argument,
          proximo_passo: plan.content.nextStep,
        }
      : null,
  };
  const ctx = { companyId: company.id, opportunityId: opp.id };
  const usable = new Set(basisOf(analysis, company, claims).usableClaimIds);
  startRun(
    'mensagem',
    ctx,
    {
      task: 'mensagem',
      label: `${previous ? 'reescrevendo' : 'escrevendo'} a mensagem para ${company.name}`,
      promptFile: mensagem.PROMPT_FILE,
      systemPrompt: mensagem.SYSTEM_PROMPT,
      userPrompt: mensagem.buildUserPrompt(data, instruction),
      schema: mensagem.SCHEMA,
    },
    async (outcome) => {
      const out = outcome.output;
      if (
        outcome.status !== 'done' ||
        !out ||
        typeof out.body !== 'string' ||
        out.body.trim().length < 10
      ) {
        const text = failureText(outcome, `Mensagem para ${company.name} não escrita`);
        bus.emit('notice', text);
        return { error: text };
      }
      if (activeSuppression(company.id)) {
        const text = `A empresa ${company.name} entrou em "Não contatar": a mensagem não foi salva.`;
        bus.emit('notice', text);
        return { error: text };
      }
      // A versão anterior pode ter sido editada à mão enquanto o Claude escrevia: a nova entra
      // depois da mais nova, na mesma linha.
      const head = previous ? latestOf(previous) : null;
      const now = contactStateOf(opp.id);
      const id = await insertMessage(
        {
          opportunityId: opp.id,
          companyId: company.id,
          planId: plan?.id || null,
          replyToInteractionId: replyTo?.id || previous?.replyToInteractionId || null,
          kind,
          channel,
          tone,
          subject: channel === 'email' ? str(out.subject, 160) || null : null,
          body: withContactFooter(out.body, footerPolicy(), now),
          origin: 'ai',
          claimRefs: (previous?.claimRefs || plan?.claimRefs || []).filter((r) => usable.has(r)),
          isDemo: opp.isDemo,
          ...aiMeta(outcome, mensagem.PROMPT_VERSION),
        },
        head ? { threadId: head.threadId, version: head.version + 1 } : {},
      );
      record(previous ? 'mensagem.reescrita' : 'mensagem.gerada', {
        actor: 'claude',
        target: company.name,
        targetId: opp.id,
      });
      return { opportunityId: opp.id, messageId: id };
    },
  );
}

export async function newMessage(oppId, raw) {
  const opp = requireOpen(oppId);
  const kind = [...OPENING_KINDS, ...FOLLOWING_KINDS].includes(raw.kind) ? raw.kind : 'follow_up';
  const replyTo = raw.replyToInteractionId ? interactionById(raw.replyToInteractionId) : null;
  const channel = TEXT_CHANNELS.includes(raw.channel) ? raw.channel : 'email';
  const ci = channelIssues(channel, contactStateOf(oppId));
  if (ci.length) throw new FormError({ channel: ci[0].message });
  await generateMessage({
    opp,
    kind,
    tone: raw.tone || 'consultative',
    channel,
    instruction: str(raw.instruction, 800),
    previous: null,
    replyTo,
  });
}

export async function rewriteMessage(messageId, raw) {
  const m = messageById(messageId);
  if (!m || !isLatest(m)) throw new FormError({}, ['Reescreva a versão mais nova da mensagem.']);
  if (m.status === 'discarded') throw new FormError({}, ['Esta mensagem foi descartada.']);
  const opp = requireOpen(m.opportunityId);
  const instruction = str(raw.instruction, 800);
  if (!instruction && !raw.tone)
    throw new FormError({ instruction: 'Diga o que mudar (ou escolha outro tom).' });
  await generateMessage({
    opp,
    kind: m.kind,
    tone: raw.tone || m.tone || 'consultative',
    channel: m.channel,
    instruction,
    previous: m,
    replyTo: m.replyToInteractionId ? interactionById(m.replyToInteractionId) : null,
  });
}

// ---------------------------------------------------------------------------------------------
// Aprovação (regra 2): travada pelo hash do conteúdo, 72 horas, uso único
// ---------------------------------------------------------------------------------------------

export async function approveMessage(messageId) {
  const m = messageById(messageId);
  if (!m) throw new FormError({}, ['Mensagem não encontrada.']);
  if (!isLatest(m)) throw new FormError({}, ['Aprove a versão mais nova desta mensagem.']);
  if (m.status !== 'draft') throw new FormError({}, ['Só um rascunho pode ser aprovado.']);
  const opp = requireOpen(m.opportunityId);
  assertNotSuppressed(opp.companyId);
  const clearance = clearanceOf(opp);
  if (!clearance) {
    const gate = gateOf(opp.offerId || null);
    throw new FormError({}, [
      'A conformidade para abordar não está pronta. Falta:',
      ...gate.items.filter((i) => i.blocking && !i.ok).map((i) => `${i.label}: ${i.detail}`),
    ]);
  }
  const issues = issuesOf(m);
  if (issues.length) {
    throw new FormError(
      {},
      issues.map((i) => i.message),
    );
  }
  const hash = await payloadHashOf(m);
  const id = newId();
  const decidedAt = nowIso();
  await withRetry(() =>
    db()
      .doc(`aprovacoes/${id}`)
      .set({
        messageId: m.id,
        opportunityId: opp.id,
        companyId: opp.companyId,
        payloadHash: hash,
        channel: m.channel,
        status: 'approved',
        clearance,
        decidedAt,
        expiresAt: new Date(Date.parse(decidedAt) + APPROVAL_MS).toISOString(),
        revokedAt: null,
        revokeReason: '',
        usedAt: null,
        isDemo: opp.isDemo,
      }),
  );
  await withRetry(() =>
    db()
      .doc(`mensagens/${m.id}`)
      .update({ status: 'approved', payloadHash: hash, approvalId: id, decidedAt }),
  );
  record('mensagem.aprovada', {
    target: opp.companyName,
    targetId: opp.id,
    summary: `${m.subject || m.body.slice(0, 80)} (vale por ${APPROVAL_VALIDITY_DAYS * 24} horas)`,
  });
  return id;
}

export async function revokeApproval(messageId, reason = '') {
  const m = messageById(messageId);
  if (!m?.approvalId) throw new FormError({}, ['Esta mensagem não tem aprovação.']);
  if (usedApproval(m.approvalId))
    throw new FormError({}, ['A aprovação já foi usada num contato registrado.']);
  await withRetry(() =>
    db()
      .doc(`aprovacoes/${m.approvalId}`)
      .update({ status: 'revoked', revokedAt: nowIso(), revokeReason: str(reason, 300) }),
  );
  await withRetry(() =>
    db().doc(`mensagens/${m.id}`).update({ status: 'draft', approvalId: null, payloadHash: '' }),
  );
  record('aprovacao.revogada', { targetId: m.opportunityId, summary: str(reason, 200) });
}

// ---------------------------------------------------------------------------------------------
// Contatos registrados: o que você enviou, o que a empresa respondeu, notas
// ---------------------------------------------------------------------------------------------

function parseWhen(value, field = 'occurredAt') {
  const at = value ? new Date(value) : new Date();
  if (Number.isNaN(at.getTime())) throw new FormError({ [field]: 'Data e hora inválidas.' });
  if (at.getTime() > Date.now() + FUTURE_TOLERANCE_MS)
    throw new FormError({ [field]: 'A data não pode estar no futuro.' });
  // O campo vai até o minuto: o minuto corrente vale como "agora", com os segundos, para a
  // ordem da conversa não inverter um registro feito logo depois de outro.
  const now = new Date();
  if (Math.floor(at.getTime() / 60000) === Math.floor(now.getTime() / 60000))
    return now.toISOString();
  return at.toISOString();
}

const latestIso = (a, b) => (!a ? b : !b ? a : a > b ? a : b);

async function insertInteraction(opp, fields) {
  const id = newId();
  await withRetry(() =>
    db()
      .doc(`interacoes/${id}`)
      .set({
        opportunityId: opp.id,
        companyId: opp.companyId,
        createdAt: nowIso(),
        isDemo: opp.isDemo,
        ...fields,
      }),
  );
  return id;
}

/**
 * Registra que você enviou a mensagem aprovada (fora do app). Confere a aprovação de novo:
 * versão, hash, validade, supressão, conformidade e uso único.
 */
export async function recordOutbound(messageId, raw = {}) {
  const m = messageById(messageId);
  if (!m) throw new FormError({}, ['Mensagem não encontrada.']);
  const opp = requireOpen(m.opportunityId);
  const problems = await messageProblems(m);
  if (problems.length)
    throw new FormError({}, ['Este contato não pode ser registrado:', ...problemTexts(problems)]);
  const approval = approvalById(m.approvalId);
  // O campo do formulário vai até o minuto: no mesmo minuto da aprovação, vale a hora dela.
  const typed = parseWhen(raw.occurredAt);
  if (Date.parse(typed) < Math.floor(Date.parse(approval.decidedAt) / 60000) * 60000)
    throw new FormError({ occurredAt: 'O envio não pode ser anterior à aprovação.' });
  const occurredAt = latestIso(typed, approval.decidedAt);
  const id = await insertInteraction(opp, {
    direction: 'outbound',
    channel: m.channel,
    occurredAt,
    subject: m.subject || '',
    body: m.body,
    messageId: m.id,
    approvalId: approval.id,
  });
  await withRetry(() => db().doc(`aprovacoes/${approval.id}`).update({ usedAt: nowIso() }));
  const patch = {
    lastOutboundAt: latestIso(opp.lastOutboundAt, occurredAt),
    lastInteractionAt: latestIso(opp.lastInteractionAt, occurredAt),
  };
  const from = opp.stage;
  if (raw.moveStage !== false && before(opp.stage, 'contacted')) patch.stage = 'contacted';
  await patchOpportunity(opp, patch);
  if (patch.stage) await writeStage(opp, from, 'contacted', 'Contato feito registrado.');
  const days = Number(raw.followUpDays) || 0;
  if (days > 0) {
    await createTask(opp.id, {
      kind: 'follow_up',
      title: 'Retomar o contato',
      dueOn: todayLocal(new Date(Date.now() + days * DAY)),
    });
  }
  record('contato.registrado', {
    target: opp.companyName,
    targetId: opp.id,
    summary: `${m.subject || m.body.slice(0, 80)}`,
  });
  return id;
}

/**
 * Registra a resposta da empresa. Pedido para parar é honrado na hora, por regra (sem esperar a
 * IA): a empresa entra em "Não contatar" e os follow-ups abertos são cancelados.
 */
export async function recordInbound(oppId, raw) {
  const opp = requireOpen(oppId);
  const text = String(raw.text || '')
    .replace(/\r\n/g, '\n')
    .trim()
    .slice(0, 8000);
  if (text.length < 2) throw new FormError({ text: 'Cole o que a empresa escreveu.' });
  const channel = [
    'email',
    'linkedin_manual',
    'phone',
    'in_person',
    'whatsapp_optin',
    'other',
  ].includes(raw.channel)
    ? raw.channel
    : 'email';
  const occurredAt = parseWhen(raw.occurredAt);
  const ownText = replyOwnText(text);
  const stop = detectStopRequest(text, { optOutText: footerPolicy().optOutText });
  const id = await insertInteraction(opp, {
    direction: 'inbound',
    channel,
    occurredAt,
    subject: str(raw.subject, 200),
    body: text,
    ownText: ownText.slice(0, 6000),
    stopPhrase: stop.matched ? stop.phrase : null,
    analysis: null,
    retainUntil: new Date(Date.now() + RETENTION_DAYS * DAY).toISOString(),
  });
  const patch = {
    lastInboundAt: latestIso(opp.lastInboundAt, occurredAt),
    lastInteractionAt: latestIso(opp.lastInteractionAt, occurredAt),
  };
  const from = opp.stage;
  if (!stop.matched && raw.moveStage !== false && before(opp.stage, 'in_conversation'))
    patch.stage = 'in_conversation';
  await patchOpportunity(opp, patch);
  if (patch.stage) await writeStage(opp, from, 'in_conversation', 'Resposta recebida registrada.');
  if (stop.matched) await stopContact(opp, 'opt_out', 'reply_rule', `Resposta: "${stop.phrase}"`);
  record('resposta.registrada', {
    target: opp.companyName,
    targetId: opp.id,
    summary: stop.matched ? `Pedido para parar detectado ("${stop.phrase}").` : str(ownText, 120),
  });
  return { interactionId: id, stop };
}

export async function recordNote(oppId, raw) {
  const opp = opportunityById(oppId);
  if (!opp) throw new FormError({}, ['Oportunidade não encontrada.']);
  const text = str(raw.text, 2000);
  if (text.length < 2) throw new FormError({ text: 'Escreva a nota.' });
  await insertInteraction(opp, {
    direction: 'note',
    channel: 'other',
    occurredAt: nowIso(),
    subject: '',
    body: text,
  });
  record('nota.registrada', { target: opp.companyName, targetId: opp.id });
}

/** Lê a resposta com o Claude (resposta/v1): classificação, incerteza e sugestão. */
export async function analyzeReply(interactionId) {
  const item = interactionById(interactionId);
  if (!item || item.direction !== 'inbound') throw new FormError({}, ['Resposta não encontrada.']);
  const opp = opportunityById(item.opportunityId);
  const company = requireCompany(opp.companyId);
  const plan = planFor(opp.id);
  const lastOut = interactionsOf(opp.id)
    .filter((i) => i.direction === 'outbound' && i.occurredAt <= item.occurredAt)
    .at(-1);
  const cases = citableCases(opp.offerId || null, Boolean(company.isDemo));
  const data = {
    hoje: todayLocal(),
    agencia: agencyName(),
    empresa: company.name,
    proposta: plan?.content?.proposal
      ? { titulo: plan.content.proposal.title, servicos: plan.content.proposal.services }
      : null,
    resposta: str(item.ownText || item.body, 6000),
    ultima_mensagem_da_agencia: lastOut
      ? str(withoutContactFooter(lastOut.body || '', footerPolicy()), 2000)
      : null,
    cases: casesForAi(cases),
  };
  const ctx = { companyId: company.id, opportunityId: opp.id };
  startRun(
    'resposta',
    ctx,
    {
      task: 'resposta',
      label: `lendo a resposta de ${company.name}`,
      promptFile: resposta.PROMPT_FILE,
      systemPrompt: resposta.SYSTEM_PROMPT,
      userPrompt: resposta.buildUserPrompt(data),
      schema: resposta.SCHEMA,
    },
    async (outcome) => {
      const o = outcome.output;
      if (outcome.status !== 'done' || !o || !resposta.CLASSIFICATIONS.includes(o.classification)) {
        const text = failureText(outcome, `Leitura da resposta de ${company.name} não feita`);
        bus.emit('notice', text);
        return { error: text };
      }
      const caseRefs = new Set(cases.map((k) => k.ref));
      const analysis = {
        classification: o.classification,
        confidence: ['low', 'medium', 'high'].includes(o.confidence) ? o.confidence : 'low',
        alternatives: list(o.alternatives, 3).filter((c) => resposta.CLASSIFICATIONS.includes(c)),
        uncertainty: str(o.uncertainty, 300),
        summary: str(o.summary, 500),
        objections: list(o.objections, 4).map((t) => str(t, 200)),
        mentionedDeadline: str(o.mentionedDeadline, 120),
        qualifyingQuestions: list(o.qualifyingQuestions, 4).map((t) => str(t, 200)),
        nextStep: str(o.nextStep, 300),
        followUpInDays: Math.max(0, Math.min(180, Number(o.followUpInDays) || 0)),
        suggestedReply: {
          hasReply: Boolean(o.suggestedReply?.hasReply) && Boolean(o.suggestedReply?.body?.trim()),
          subject: str(o.suggestedReply?.subject, 160),
          body: String(o.suggestedReply?.body || '').slice(0, 1500),
        },
        caseRefs: list(o.caseRefs, 2).filter((r) => caseRefs.has(r)),
        analyzedAt: nowIso(),
        ...aiMeta(outcome, resposta.PROMPT_VERSION),
      };
      await withRetry(() => db().doc(`interacoes/${item.id}`).update({ analysis }));
      await patchOpportunity(opp, { lastClassification: analysis.classification });
      // Na dúvida entre parar e seguir, prefere parar: a supressão pode ser retirada com motivo.
      if (analysis.classification === 'stop_request' && !activeSuppression(opp.companyId))
        await stopContact(opp, 'opt_out', 'reply_ai', 'Leitura do Claude: pedido para parar.');
      record('resposta.lida', {
        actor: 'claude',
        target: company.name,
        targetId: opp.id,
        summary: analysis.summary,
      });
      return { opportunityId: opp.id, interactionId: item.id };
    },
  );
}

/** Rascunho da resposta sugerida pela leitura (passa por aprovação como qualquer mensagem). */
export async function draftSuggestedReply(interactionId) {
  const item = interactionById(interactionId);
  const reply = item?.analysis?.suggestedReply;
  if (!reply?.hasReply) throw new FormError({}, ['A leitura não sugeriu resposta.']);
  const opp = requireOpen(item.opportunityId);
  assertNotSuppressed(opp.companyId);
  const state = contactStateOf(opp.id);
  const channel =
    TEXT_CHANNELS.includes(item.channel) && channelIssues(item.channel, state).length === 0
      ? item.channel
      : 'email';
  const id = await insertMessage({
    opportunityId: opp.id,
    companyId: opp.companyId,
    planId: planFor(opp.id)?.id || null,
    replyToInteractionId: item.id,
    kind: 'reply',
    channel,
    tone: null,
    subject:
      channel === 'email' ? reply.subject || (item.subject ? `Re: ${item.subject}` : null) : null,
    body: withContactFooter(reply.body, footerPolicy(), state),
    origin: 'ai',
    isDemo: opp.isDemo,
    promptVersion: item.analysis.promptVersion,
    model: item.analysis.model,
  });
  record('mensagem.gerada', { actor: 'claude', target: opp.companyName, targetId: opp.id });
  return id;
}

// ---------------------------------------------------------------------------------------------
// Follow-ups
// ---------------------------------------------------------------------------------------------

/** Data do calendário (AAAA-MM-DD) às 12h locais, para não virar o dia em outro fuso. */
function localNoon(day) {
  const [y, mo, d] = day.split('-').map(Number);
  return new Date(y, mo - 1, d, 12, 0, 0).toISOString();
}

export async function createTask(oppId, raw) {
  const opp = requireOpen(oppId);
  // Follow-up é contato futuro: "Não contatar" barra, como no Prospector.
  assertNotSuppressed(opp.companyId);
  const fields = {};
  const title = str(raw.title, 160);
  if (title.length < 3) fields.title = 'Diga o que fazer.';
  const dueOn = String(raw.dueOn || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dueOn)) fields.dueOn = 'Escolha a data.';
  if (Object.keys(fields).length) throw new FormError(fields);
  const id = newId();
  await withRetry(() =>
    db()
      .doc(`tarefas/${id}`)
      .set({
        opportunityId: opp.id,
        companyId: opp.companyId,
        companyName: opp.companyName,
        kind: ['follow_up', 'meeting', 'proposal', 'research', 'other'].includes(raw.kind)
          ? raw.kind
          : 'follow_up',
        title,
        dueAt: localNoon(dueOn),
        status: 'open',
        cancelReason: null,
        createdAt: nowIso(),
        completedAt: null,
        isDemo: opp.isDemo,
      }),
  );
  record('tarefa.criada', { target: opp.companyName, targetId: opp.id, summary: title });
  return id;
}

async function setTask(id, patch, action) {
  const task = taskById(id);
  if (!task) throw new FormError({}, ['Follow-up não encontrado.']);
  await withRetry(() => db().doc(`tarefas/${id}`).update(patch));
  record(action, { target: task.companyName, targetId: task.opportunityId, summary: task.title });
}

export const completeTask = (id) =>
  setTask(id, { status: 'done', completedAt: nowIso() }, 'tarefa.feita');
export const cancelTask = (id) =>
  setTask(
    id,
    { status: 'cancelled', cancelReason: 'user', completedAt: nowIso() },
    'tarefa.cancelada',
  );
export async function rescheduleTask(id, dueOn) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dueOn || '')))
    throw new FormError({ dueOn: 'Escolha a data.' });
  await setTask(id, { dueAt: localNoon(dueOn) }, 'tarefa.remarcada');
}

async function cancelOpenTasks(oppId, reason) {
  for (const t of tasksOf(oppId).filter((x) => x.status === 'open')) {
    await withRetry(() =>
      db()
        .doc(`tarefas/${t.id}`)
        .update({ status: 'cancelled', cancelReason: reason, completedAt: nowIso() }),
    );
  }
}

// ---------------------------------------------------------------------------------------------
// "Não contatar" (supressão): conferida na aprovação e no registro do contato
// ---------------------------------------------------------------------------------------------

async function stopContact(opp, reason, source, note) {
  if (!activeSuppression(opp.companyId)) {
    const id = newId();
    const company = companyById(opp.companyId);
    await withRetry(() =>
      db()
        .doc(`supressoes/${id}`)
        .set({
          companyId: opp.companyId,
          companyName: opp.companyName,
          domain: company?.website ? hostOf(company.website) : '',
          reason,
          source,
          note: str(note, 300),
          createdAt: nowIso(),
          liftedAt: null,
          liftReason: '',
        }),
    );
    // A lista local só muda quando o banco avisa; marca já para as conferências desta rodada.
    R().suppressions.push({ id, companyId: opp.companyId, reason, source, liftedAt: null });
  }
  for (const o of opportunitiesOf(opp.companyId).filter((x) => !x.closedAt))
    await cancelOpenTasks(o.id, 'opt_out');
  record('supressao.criada', {
    actor: source === 'user' ? 'voce' : source === 'reply_ai' ? 'claude' : 'sistema',
    target: opp.companyName,
    targetId: opp.companyId,
    summary: `${SUPPRESSION_REASON_LABELS[reason]}${note ? ` · ${note}` : ''}`,
  });
}

export async function suppressCompany(companyId, raw) {
  const company = requireCompany(companyId);
  if (activeSuppression(companyId))
    throw new FormError({}, ['A empresa já está em "Não contatar".']);
  const reason = ['opt_out', 'refused', 'legal_request', 'manual'].includes(raw.reason)
    ? raw.reason
    : null;
  if (!reason) throw new FormError({ reason: 'Escolha o motivo.' });
  const opp = openOpportunityFor(companyId) || {
    companyId,
    companyName: company.name,
    id: null,
  };
  await stopContact(opp, reason, 'user', str(raw.note, 300));
}

export async function liftSuppression(id, reason) {
  const s = R().suppressions.find((x) => x.id === id);
  if (!s || s.liftedAt) throw new FormError({}, ['Registro não encontrado ou já retirado.']);
  if (LOCKED_SUPPRESSION_REASONS.includes(s.reason))
    throw new FormError({}, [
      'Pedido com base na lei (exclusão ou oposição) não é retirado pelo app. Se a própria empresa pedir contato de novo, registre isso numa nota e trate fora do app.',
    ]);
  const text = str(reason, 300);
  if (text.length < 10)
    throw new FormError({ liftReason: 'Explique por que retirar (pelo menos 10 caracteres).' });
  await withRetry(() =>
    db().doc(`supressoes/${id}`).update({ liftedAt: nowIso(), liftReason: text }),
  );
  record('supressao.retirada', { target: s.companyName, targetId: s.companyId, summary: text });
}

// ---------------------------------------------------------------------------------------------
// Visões: atenção do dia, funil e fila de aprovações
// ---------------------------------------------------------------------------------------------

function summaryOf(o) {
  return {
    id: o.id,
    companyId: o.companyId,
    companyName: o.companyName,
    isDemo: Boolean(o.isDemo),
    companyIsDemo: Boolean(companyById(o.companyId)?.isDemo),
    closedAt: o.closedAt || null,
    suppressed: Boolean(activeSuppression(o.companyId)),
    lastInboundAt: o.lastInboundAt || null,
    lastOutboundAt: o.lastOutboundAt || null,
    lastInteractionAt: o.lastInteractionAt || null,
    openTasks: R().tasks.filter((t) => t.opportunityId === o.id && t.status === 'open').length,
    nextAction: o.nextAction || null,
    createdAt: o.createdAt,
    // Sem oferta da Estratégia, a proposta da abordagem conta como serviço definido (ADR-0021).
    offerId: o.offerId || (o.proposalTitle ? 'proposta' : null),
  };
}

export function overview(now = new Date()) {
  const dayStart = new Date(now);
  dayStart.setHours(0, 0, 0, 0);
  const dayEnd = new Date(dayStart.getTime() + DAY);
  const open = R().opportunities.filter((o) => !o.closedAt);
  const openIds = new Set(open.map((o) => o.id));
  const drafts = new Map();
  for (const m of latestMessages()) {
    if (m.status === 'draft' && openIds.has(m.opportunityId))
      drafts.set(m.opportunityId, (drafts.get(m.opportunityId) || 0) + 1);
  }
  const openTasks = R().tasks.filter((t) => t.status === 'open' && openIds.has(t.opportunityId));
  const items = attentionItems({
    opportunities: R().opportunities.map(summaryOf),
    openTasks,
    draftsByOpportunity: drafts,
    now,
    dayStart,
    dayEnd,
  });
  return {
    items,
    open,
    overdue: openTasks.filter((t) => Date.parse(t.dueAt) < dayStart.getTime()).length,
    dueToday: openTasks.filter(
      (t) => Date.parse(t.dueAt) >= dayStart.getTime() && Date.parse(t.dueAt) < dayEnd.getTime(),
    ).length,
    drafts: [...drafts.values()].reduce((a, b) => a + b, 0),
  };
}

/** Rascunhos para revisar e mensagens aprovadas (a tela confere se ainda podem ser usadas). */
export function approvalQueue() {
  const open = new Set(
    R()
      .opportunities.filter((o) => !o.closedAt)
      .map((o) => o.id),
  );
  const heads = latestMessages().filter((m) => open.has(m.opportunityId));
  return {
    toReview: heads.filter((m) => m.status === 'draft').sort(byDesc('createdAt')),
    approved: heads.filter((m) => m.status === 'approved').sort(byDesc('decidedAt')),
  };
}

export function funnel() {
  return OPPORTUNITY_STAGES.map((stage) => ({
    stage,
    label: OPPORTUNITY_STAGE_LABELS[stage],
    items: R()
      .opportunities.filter((o) => o.stage === stage)
      .sort(byDesc('updatedAt')),
  }));
}

// ---------------------------------------------------------------------------------------------
// Quem assina (e-mail)
// ---------------------------------------------------------------------------------------------

export async function saveSenderIdentity(raw) {
  const content = parseWith(SenderIdentityContent, raw);
  const current = senderIdentity();
  if (current && sameContent(current.content, content))
    throw new FormError({}, ['Nenhuma alteração: a versão atual continua valendo.']);
  const v = { id: newId(), version: (current?.version || 0) + 1, content, createdAt: nowIso() };
  await withRetry(() => db().doc(`estrategia/assinatura/versoes/${v.id}`).set(v));
  await withRetry(() => db().doc('estrategia/assinatura').set({ current: v, updatedAt: nowIso() }));
  record('assinatura.salva', { summary: `v${v.version}` });
  return v;
}

/** E-mail montado como sai (HTML e texto), com quem assina. Null sem assinatura salva. */
export function emailPreview(message, identity = senderIdentity()?.content) {
  if (!identity || message.channel !== 'email') return null;
  return renderEmail({
    subject: message.subject || '(sem assunto)',
    body: message.body,
    policy: footerPolicy(),
    identity: emailIdentityFrom(identity),
    headerTag: null,
  });
}

export const onRelationship = (fn) => bus.on('relationship', fn);
export const onRelationshipRun = (fn) => bus.on('relationship-run', fn);
