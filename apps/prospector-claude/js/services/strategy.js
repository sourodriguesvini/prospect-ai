// Estratégia e Conformidade (A3): ofertas, rubrica, modelo de score, ICP, voz da agência, cases,
// LIA e opt-out. Mesmos formatos (contratos Zod) e mesmas regras (domínio) do Prospector, pelo
// js/vendor/dominio.js. Tudo é versionado: salvar cria versão nova; versões nunca mudam.
//
// Coleções:
//   ofertas/{id}              status, isDemo, current (versão da oferta), rubric, scoring
//   ofertas/{id}/versoes/{v}  kind 'oferta' | 'rubrica' | 'score', version, content, createdAt
//   icps/{id}                 offerId, status, isDemo, current
//   icps/{id}/versoes/{v}
//   estrategia/voz, estrategia/optout          current (versão atual)
//   estrategia/{voz|optout}/versoes/{v}
//   lias/{id}                 uma versão da LIA; aprovação e revogação gravadas uma vez cada
//   cases/{id}                case (prova), arquivado com archivedAt
import { record } from '../lib/audit.js';
import { newId, nowIso, todayLocal } from '../lib/dom.js';
import { FormError, assertNoIssues, parseWith } from '../lib/forms.js';
import { bus, store, withRetry } from '../lib/store.js';
import {
  ContactPolicyContent,
  DEFAULT_LIA_REVIEW_MONTHS,
  DRAFT_LIA,
  IcpContent,
  LiaApprovalInput,
  LiaContent,
  MAX_LIA_REVIEW_MONTHS,
  OfferContent,
  ProofAssetInput,
  RubricContent,
  ScoringModelContent,
  VoiceGuideContent,
  addDays,
  addMonths,
  approachClearance,
  assessApproachWithoutOffer,
  assessReadiness,
  canChangeStatus,
  effectiveLia,
  icpActivationIssues,
  icpContentIssues,
  liaApprovalIssues,
  liaRevocationIssues,
  liaStatus,
  offerActivationIssues,
  offerCompletenessGaps,
  offerContentIssues,
  proofAssetIssues,
  rubricIssues,
  sameContent,
  scoringModelIssues,
} from '../vendor/dominio.js';

export const STATUS_LABELS = { draft: 'Rascunho', active: 'Ativa', archived: 'Arquivada' };
export const ICP_STATUS_LABELS = { draft: 'Rascunho', active: 'Ativo', archived: 'Arquivado' };
export const STATUS_TONES = { draft: 'warning', active: 'success', archived: '' };

export const UNCHANGED =
  'Nenhuma alteração: a versão atual continua valendo e nenhuma nova foi criada.';

const MESSAGES = {
  activation_blocked: 'Ainda não dá para ativar. Falta:',
  invalid_status_change: 'Essa mudança de status não é permitida.',
  offer_active_incomplete:
    'Esta oferta está ativa e precisa continuar completa. Para tirar esses itens, volte-a para rascunho primeiro.',
  icp_active_incomplete:
    'Este ICP está ativo e precisa de ao menos um CNAE, UF ou município. Para tirar o recorte, pause-o primeiro.',
  not_found: 'Não encontrado. Ele pode ter sido apagado pelo armazenamento.',
  case_archived: 'Este case está arquivado e não pode mais ser editado.',
};

/**
 * Padrão da LIA para este app. O texto do domínio fala da IA local (Ollama); aqui a pesquisa e
 * a redação usam o Claude (Anthropic) e os dados ficam no claude.ai, então finalidade, riscos e
 * salvaguardas dizem isso (ADR-0022, emenda da A3). A conclusão continua em branco de propósito.
 */
export const LIA_DRAFT = {
  ...DRAFT_LIA,
  purpose:
    'Prospecção comercial B2B: identificar empresas com sinais de necessidade de branding e contatar, uma a uma, a pessoa responsável pela marca ou pelo marketing, com mensagem aprovada por humano. A pesquisa e a redação usam o Claude (Anthropic), pelo Claude Code da agência; os dados ficam no armazenamento do app no claude.ai, acessível só pela conta da agência. Nenhuma mensagem sai sem revisão humana, e o app não envia mensagens: quem envia é a agência.',
  risks:
    'Incômodo com mensagem não solicitada; contato com quem não é responsável pela marca; uso de dado desatualizado; conclusões erradas sobre a pessoa ou a empresa em texto gerado por IA; reunião de dados públicos num perfil; tratamento por provedor de IA e armazenamento em nuvem fora do Brasil (Anthropic, transferência internacional); incidente de segurança com a conta; falha em honrar um pedido de oposição; excesso de mensagens de acompanhamento.',
  safeguards:
    'Em vigor: aprovação humana de cada mensagem, travada pelo conteúdo exato e válida por 72 horas; contato 1:1 e em volume baixo, enviado pela própria agência; lista fechada de dados pessoais (sem CPF nem dado sensível); dados só na conta da agência no claude.ai (regra só-dono); aviso de oposição e canal do titular em toda primeira mensagem; supressão ("Não contatar") conferida na aprovação e no registro do contato. A implementar: prazo de retenção com exclusão automática. Esta avaliação é revista até a data definida na aprovação, ou antes, se mudar a origem, a categoria de dado, o provedor de IA ou o canal.',
};

const S = () => store.strategy;
const db = () => store.db;
const today = () => todayLocal();

// ---------------------------------------------------------------------------------------------
// Leitura
// ---------------------------------------------------------------------------------------------

export const offerById = (id) => S().offers.find((o) => o.id === id) || null;
export const icpById = (id) => S().icps.find((p) => p.id === id) || null;
export const caseById = (id) => S().cases.find((c) => c.id === id) || null;
export const liaById = (id) => S().lias.find((v) => v.id === id) || null;
const setting = (key) => S().settings.find((d) => d.id === key) || null;
export const voiceGuide = () => setting('voz')?.current || null;
export const contactPolicy = () => setting('optout')?.current || null;
export const offerName = (offer) => offer?.current?.content?.name || 'Oferta sem conteúdo';
export const icpName = (icp) => icp?.current?.content?.name || 'ICP sem nome';

/** Retrato no formato StrategySnapshot do contrato (entrada da prontidão). */
export function snapshot() {
  const s = S();
  return {
    offers: s.offers.map((o) => ({
      id: o.id,
      status: o.status,
      isDemo: Boolean(o.isDemo),
      createdAt: o.createdAt,
      updatedAt: o.updatedAt,
      current: o.current || null,
    })),
    rubrics: s.offers.filter((o) => o.rubric).map((o) => o.rubric),
    scoringModels: s.offers.filter((o) => o.scoring).map((o) => o.scoring),
    icps: s.icps.map((p) => ({
      id: p.id,
      offerId: p.offerId,
      status: p.status,
      isDemo: Boolean(p.isDemo),
      createdAt: p.createdAt,
      updatedAt: p.updatedAt,
      current: p.current || null,
    })),
    voiceGuide: voiceGuide(),
    contactPolicy: contactPolicy(),
    liaVersions: s.lias.map(liaVersion),
    proofAssets: s.cases.map((c) => ({
      offerId: c.offerId ?? null,
      title: c.title,
      segment: c.segment || '',
      summary: c.summary,
      results: c.results || '',
      publicOk: Boolean(c.publicOk),
      consentRef: c.consentRef || '',
      id: c.id,
      isDemo: Boolean(c.isDemo),
      archivedAt: c.archivedAt || null,
      createdAt: c.createdAt,
      updatedAt: c.updatedAt,
    })),
  };
}

const liaVersion = (v) => ({
  id: v.id,
  version: v.version,
  content: v.content,
  createdAt: v.createdAt,
  approvedAt: v.approvedAt || null,
  reviewDueOn: v.reviewDueOn || null,
  revokedAt: v.revokedAt || null,
});

/** Prontidão para descobrir e para abordar (o mesmo checklist do Prospector). */
export const readiness = (scope = {}) => assessReadiness(snapshot(), today(), scope);

/** Barreira de abordagem sem oferta (ADR-0021): voz, opt-out e LIA. */
export const approachGateWithoutOffer = () => assessApproachWithoutOffer(snapshot(), today());

/** Versões conferidas para uma abordagem; null quando a barreira não está liberada. */
export const clearanceFor = (scope) => approachClearance(snapshot(), today(), scope);

export function compliance() {
  const versions = S().lias.map(liaVersion);
  const t = today();
  return {
    effective: effectiveLia(versions, t),
    versions: versions
      .slice()
      .sort((a, b) => b.version - a.version)
      .map((v) => ({ ...v, status: liaStatus(v, versions, t) })),
    suggestedReviewDueOn: addMonths(t, DEFAULT_LIA_REVIEW_MONTHS),
    minReviewDueOn: addDays(t, 1),
    maxReviewDueOn: addMonths(t, MAX_LIA_REVIEW_MONTHS),
  };
}

/** Versões salvas (mais recente primeiro). */
export async function versionsOf(path, kind) {
  const snap = await db().collection(path).orderBy('version', 'desc').limit(100).get();
  return snap.docs.map((d) => ({ id: d.id, ...d.data() })).filter((v) => !kind || v.kind === kind);
}

// ---------------------------------------------------------------------------------------------
// Ofertas, rubrica e modelo de score
// ---------------------------------------------------------------------------------------------

function newVersion(content, version, extra = {}) {
  return { id: newId(), version, content, createdAt: nowIso(), ...extra };
}

async function writeVersion(path, v, kind) {
  await withRetry(() =>
    db()
      .doc(`${path}/${v.id}`)
      .set({ ...v, ...(kind ? { kind } : {}) }),
  );
}

export async function createOffer(raw) {
  const content = parseWith(OfferContent, raw);
  assertNoIssues(offerContentIssues(content));
  const id = newId();
  const current = newVersion(content, 1, { offerId: id });
  const at = nowIso();
  await writeVersion(`ofertas/${id}/versoes`, current, 'oferta');
  await withRetry(() =>
    db().doc(`ofertas/${id}`).set({
      status: 'draft',
      isDemo: false,
      createdAt: at,
      updatedAt: at,
      current,
      rubric: null,
      scoring: null,
    }),
  );
  record('oferta.criada', { target: content.name, targetId: id });
  return id;
}

function mustOffer(id) {
  const offer = offerById(id);
  if (!offer) throw new FormError({}, [MESSAGES.not_found]);
  return offer;
}

export async function updateOffer(id, raw) {
  const offer = mustOffer(id);
  const content = parseWith(OfferContent, raw);
  assertNoIssues(offerContentIssues(content));
  if (offer.current && sameContent(offer.current.content, content)) return { changed: false };
  if (offer.status === 'active') {
    const gaps = offerCompletenessGaps(content);
    if (gaps.length)
      throw new FormError({}, [`${MESSAGES.offer_active_incomplete} Falta: ${gaps.join(', ')}.`]);
  }
  const current = newVersion(content, (offer.current?.version || 0) + 1, { offerId: id });
  await writeVersion(`ofertas/${id}/versoes`, current, 'oferta');
  await withRetry(() => db().doc(`ofertas/${id}`).update({ current, updatedAt: nowIso() }));
  record('oferta.editada', { target: content.name, targetId: id, summary: `v${current.version}` });
  return { changed: true, version: current.version };
}

export function activationIssuesOf(offer) {
  return offerActivationIssues({
    current: offer.current?.content || null,
    hasRubric: Boolean(offer.rubric),
    hasScoringModel: Boolean(offer.scoring),
  }).map((i) => i.message);
}

const OFFER_STATUS_ACTIONS = {
  active: 'oferta.ativada',
  draft: 'oferta.rascunho',
  archived: 'oferta.arquivada',
};

export async function changeOfferStatus(id, to) {
  const offer = mustOffer(id);
  if (!canChangeStatus(offer.status, to)) throw new FormError({}, [MESSAGES.invalid_status_change]);
  if (to === 'active') {
    const issues = activationIssuesOf(offer);
    if (issues.length) throw new FormError({}, [MESSAGES.activation_blocked, ...issues]);
  }
  await withRetry(() => db().doc(`ofertas/${id}`).update({ status: to, updatedAt: nowIso() }));
  record(OFFER_STATUS_ACTIONS[to], { target: offerName(offer), targetId: id });
}

export async function saveRubric(offerId, raw) {
  const offer = mustOffer(offerId);
  const content = parseWith(RubricContent, raw);
  assertNoIssues(rubricIssues(content));
  if (offer.rubric && sameContent(offer.rubric.content, content)) return { changed: false };
  const rubric = newVersion(content, (offer.rubric?.version || 0) + 1, { offerId });
  await writeVersion(`ofertas/${offerId}/versoes`, rubric, 'rubrica');
  await withRetry(() => db().doc(`ofertas/${offerId}`).update({ rubric, updatedAt: nowIso() }));
  record('rubrica.salva', {
    target: offerName(offer),
    targetId: offerId,
    summary: `v${rubric.version}`,
  });
  return { changed: true, version: rubric.version };
}

export async function saveScoringModel(offerId, raw) {
  const offer = mustOffer(offerId);
  const content = parseWith(ScoringModelContent, raw);
  assertNoIssues(scoringModelIssues(content));
  if (offer.scoring && sameContent(offer.scoring.content, content)) return { changed: false };
  const scoring = newVersion(content, (offer.scoring?.version || 0) + 1, { offerId });
  await writeVersion(`ofertas/${offerId}/versoes`, scoring, 'score');
  await withRetry(() => db().doc(`ofertas/${offerId}`).update({ scoring, updatedAt: nowIso() }));
  record('score.salvo', {
    target: offerName(offer),
    targetId: offerId,
    summary: `v${scoring.version}`,
  });
  return { changed: true, version: scoring.version };
}

// ---------------------------------------------------------------------------------------------
// ICP
// ---------------------------------------------------------------------------------------------

export async function createIcp(offerId, raw) {
  const offer = mustOffer(offerId);
  if (offer.status === 'archived')
    throw new FormError({}, ['A oferta está arquivada: reabra-a antes de criar um ICP.']);
  const content = parseWith(IcpContent, raw);
  assertNoIssues(icpContentIssues(content));
  const id = newId();
  const current = newVersion(content, 1, { icpId: id });
  const at = nowIso();
  await writeVersion(`icps/${id}/versoes`, current);
  await withRetry(() =>
    db()
      .doc(`icps/${id}`)
      .set({ offerId, status: 'draft', isDemo: false, createdAt: at, updatedAt: at, current }),
  );
  record('icp.criado', { target: content.name, targetId: id, summary: offerName(offer) });
  return id;
}

function mustIcp(id) {
  const icp = icpById(id);
  if (!icp) throw new FormError({}, [MESSAGES.not_found]);
  return icp;
}

export async function updateIcp(id, raw) {
  const icp = mustIcp(id);
  const content = parseWith(IcpContent, raw);
  assertNoIssues(icpContentIssues(content));
  if (icp.current && sameContent(icp.current.content, content)) return { changed: false };
  if (icp.status === 'active' && icpActivationIssues(content).length)
    throw new FormError({}, [MESSAGES.icp_active_incomplete]);
  const current = newVersion(content, (icp.current?.version || 0) + 1, { icpId: id });
  await writeVersion(`icps/${id}/versoes`, current);
  await withRetry(() => db().doc(`icps/${id}`).update({ current, updatedAt: nowIso() }));
  record('icp.editado', { target: content.name, targetId: id, summary: `v${current.version}` });
  return { changed: true, version: current.version };
}

export const icpActivationProblems = (icp) =>
  icp.current ? icpActivationIssues(icp.current.content).map((i) => i.message) : ['Sem conteúdo.'];

const ICP_STATUS_ACTIONS = {
  active: 'icp.ativado',
  draft: 'icp.pausado',
  archived: 'icp.arquivado',
};

export async function changeIcpStatus(id, to) {
  const icp = mustIcp(id);
  if (!canChangeStatus(icp.status, to)) throw new FormError({}, [MESSAGES.invalid_status_change]);
  if (to === 'active') {
    const issues = icpActivationProblems(icp);
    if (issues.length) throw new FormError({}, [MESSAGES.activation_blocked, ...issues]);
  }
  await withRetry(() => db().doc(`icps/${id}`).update({ status: to, updatedAt: nowIso() }));
  record(icp.status === 'archived' ? 'icp.reaberto' : ICP_STATUS_ACTIONS[to], {
    target: icpName(icp),
    targetId: id,
  });
}

// ---------------------------------------------------------------------------------------------
// Voz da agência e política de contato (opt-out)
// ---------------------------------------------------------------------------------------------

async function saveSetting(key, Schema, raw, action, label) {
  const content = parseWith(Schema, raw);
  const current = setting(key)?.current || null;
  if (current && sameContent(current.content, content)) return { changed: false };
  const next = newVersion(content, (current?.version || 0) + 1);
  await writeVersion(`estrategia/${key}/versoes`, next);
  await withRetry(() => db().doc(`estrategia/${key}`).set({ current: next, updatedAt: nowIso() }));
  record(action, { target: label, summary: `v${next.version}` });
  return { changed: true, version: next.version };
}

export const saveVoiceGuide = (raw) =>
  saveSetting('voz', VoiceGuideContent, raw, 'voz.salva', 'Voz da agência');

export const saveContactPolicy = (raw) =>
  saveSetting('optout', ContactPolicyContent, raw, 'optout.salvo', 'Identificação e opt-out');

// ---------------------------------------------------------------------------------------------
// Cases
// ---------------------------------------------------------------------------------------------

function checkCaseOffer(input) {
  if (!input.offerId) return;
  const offer = offerById(input.offerId);
  if (!offer || offer.status === 'archived')
    throw new FormError({ offerId: 'Escolha uma oferta que não esteja arquivada.' });
}

export async function createCase(raw) {
  const input = parseWith(ProofAssetInput, raw);
  assertNoIssues(proofAssetIssues(input));
  checkCaseOffer(input);
  const id = newId();
  const at = nowIso();
  await withRetry(() =>
    db()
      .doc(`cases/${id}`)
      .set({ ...input, isDemo: false, archivedAt: null, createdAt: at, updatedAt: at }),
  );
  record('case.criado', { target: input.title, targetId: id });
  return id;
}

export async function updateCase(id, raw) {
  const current = caseById(id);
  if (!current) throw new FormError({}, [MESSAGES.not_found]);
  if (current.archivedAt) throw new FormError({}, [MESSAGES.case_archived]);
  const input = parseWith(ProofAssetInput, raw);
  assertNoIssues(proofAssetIssues(input));
  checkCaseOffer(input);
  const before = ProofAssetInput.parse({ ...current, offerId: current.offerId ?? null });
  if (sameContent(before, input)) return { changed: false };
  await withRetry(() =>
    db()
      .doc(`cases/${id}`)
      .update({ ...input, updatedAt: nowIso() }),
  );
  record('case.editado', { target: input.title, targetId: id });
  return { changed: true };
}

export async function archiveCase(id) {
  const current = caseById(id);
  if (!current || current.archivedAt) return;
  const at = nowIso();
  await withRetry(() => db().doc(`cases/${id}`).update({ archivedAt: at, updatedAt: at }));
  record('case.arquivado', { target: current.title, targetId: id });
}

// ---------------------------------------------------------------------------------------------
// LIA
// ---------------------------------------------------------------------------------------------

/**
 * Salva uma versão nova em rascunho. Mesmo texto da última versão ainda em rascunho = nada muda;
 * mesmo texto de uma versão já aprovada cria versão nova (é assim que se renova).
 */
export async function saveLia(raw) {
  const content = parseWith(LiaContent, raw);
  const latest =
    S()
      .lias.slice()
      .sort((a, b) => b.version - a.version)[0] || null;
  if (latest && !latest.approvedAt && sameContent(latest.content, content))
    return { changed: false };
  const id = newId();
  const version = (latest?.version || 0) + 1;
  await withRetry(() =>
    db().doc(`lias/${id}`).set({
      version,
      content,
      createdAt: nowIso(),
      approvedAt: null,
      reviewDueOn: null,
      revokedAt: null,
    }),
  );
  record('lia.salva', { target: `LIA v${version}`, targetId: id });
  return { changed: true, version, id };
}

export async function approveLia(id, raw) {
  const target = liaById(id);
  if (!target) throw new FormError({}, [MESSAGES.not_found]);
  const input = parseWith(LiaApprovalInput, raw);
  const all = S().lias.map(liaVersion);
  assertNoIssues(liaApprovalIssues(liaVersion(target), all, input.reviewDueOn, today()));
  const approvedAt = nowIso();
  await withRetry(() =>
    db().doc(`lias/${id}`).update({ approvedAt, reviewDueOn: input.reviewDueOn }),
  );
  record('lia.aprovada', {
    target: `LIA v${target.version}`,
    targetId: id,
    summary: `Aprovada em ${approvedAt}; revisão até ${input.reviewDueOn}.`,
  });
}

export async function revokeLia(id, confirmed) {
  const target = liaById(id);
  if (!target) throw new FormError({}, [MESSAGES.not_found]);
  if (!confirmed)
    throw new FormError({
      confirmed:
        'Confirme que entende que, sem LIA em vigor, todas as ações de abordagem ficam bloqueadas.',
    });
  assertNoIssues(liaRevocationIssues(liaVersion(target), S().lias.map(liaVersion)));
  await withRetry(() => db().doc(`lias/${id}`).update({ revokedAt: nowIso() }));
  record('lia.revogada', { target: `LIA v${target.version}`, targetId: id });
}

// ---------------------------------------------------------------------------------------------
// Descobrir: ICP e modelo de score que orientam a triagem
// ---------------------------------------------------------------------------------------------

/** ICPs que podem orientar o Descobrir: ativos, com conteúdo, de oferta ativa e não demo. */
export function discoveryIcps() {
  return S()
    .icps.filter((p) => p.status === 'active' && p.current && !p.isDemo)
    .filter((p) => offerById(p.offerId)?.status === 'active');
}

/**
 * Estratégia da pesquisa (como `loadStrategy` do app atual): o ICP pedido ou o primeiro ativo,
 * a oferta dele e o modelo de score atual dela. Sem ICP: a primeira oferta ativa (só para o
 * modelo de score). Nada disso bloqueia a pesquisa.
 */
export function discoveryStrategy(icpId) {
  const icps = discoveryIcps();
  const icp = (icpId && icps.find((p) => p.id === icpId)) || (icpId ? null : icps[0]) || null;
  const offer = icp
    ? offerById(icp.offerId)
    : S().offers.find((o) => o.status === 'active' && !o.isDemo) || null;
  const scoring = offer?.scoring || null;
  const c = icp?.current?.content || null;
  return {
    icpId: icp?.id || null,
    icpVersionId: icp?.current?.id || null,
    icpName: c?.name || null,
    offerId: offer?.id || null,
    offerName: offer?.current?.content?.name || null,
    scoringModelVersionId: scoring?.id || null,
    triageIcp: c
      ? {
          versionId: icp.current.id,
          ufs: c.filters.ufs,
          municipalities: c.filters.municipalities,
          sizes: c.filters.sizes,
          exclusions: {
            domains: c.exclusions.domains,
            cnpjRoots: c.exclusions.cnpjRoots,
            municipalities: c.exclusions.municipalities,
          },
        }
      : null,
    triageScoring: scoring ? { versionId: scoring.id, weights: scoring.content.weights } : null,
  };
}

/** Avisa as telas quando a estratégia muda (para a prontidão nunca ficar velha). */
export const onStrategy = (fn) => bus.on('strategy', fn);
