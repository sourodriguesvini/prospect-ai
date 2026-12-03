// Pesquisa de pessoas do Copiloto (A5, doc 18): o pedido vira critérios e plano pelas MESMAS regras
// do Prospector (packages/domain/src/research, em vendor/dominio.js); o Claude Code faz as buscas
// de cada lote e copia o que os resultados dizem; o app confere cada trecho contra o que passou na
// pesquisa, extrai por regra, deduplica, respeita quem pediu para não ser contatado e marca a
// cobertura da LIA. Nada aqui contata ninguém.
// Caminhos: pesquisas/{id}, pesquisas/{id}/achados/{id}, identidades/{hash} (uma por achado, para
// não repetir) e supressoes-pessoas/{hash} (opt-out por identidade, variações e e-mail).
import {
  COMMERCIAL_PROFILES,
  DEFAULT_COMMERCIAL_PROFILE_ID,
  PEOPLE_AGGREGATOR_HOSTS,
  PROFESSIONAL_DIRECTORY_HOSTS,
  RESEARCH_MAX_COUNT,
  RESEARCH_MAX_CREDITS,
  UF_INFO,
  creditCapFor,
  extractCandidates,
  interpretResearchRequest,
  interpretResearchRevision,
  nextBatch,
  planResearch,
  replanResearch,
  researchBreakdown,
} from '../vendor/dominio.js';
import { record } from '../lib/audit.js';
import { hostOf, newId, nowIso, str, todayLocal, urlKey } from '../lib/dom.js';
import { canRun, engine, runClaude } from '../lib/engine.js';
import { bus, dbMessage, store, watch, withRetry } from '../lib/store.js';
import {
  PROMPT_FILE,
  PROMPT_VERSION,
  SCHEMA,
  SYSTEM_PROMPT,
  buildUserPrompt,
} from '../prompts/pesquisa-pessoas-v1.js';
import { quoteFound } from './discovery.js';
import { compliance } from './strategy.js';

export const RETENTION_DAYS = 365;
/** Pessoa sem LIA que a cubra: guardada só para revisão, por menos tempo. */
export const UNCOVERED_RETENTION_DAYS = 90;
const BATCH_SIZE = 4;
const BATCH_TIMEOUT_MS = 12 * 60 * 1000;
export const MAX_OPEN_RESEARCH = 3;
const DAY_MS = 86400000;
const OPEN = new Set(['queued', 'running']);
const TERMINAL = new Set(['done', 'failed', 'cancelled']);

/** Lote em andamento (o motor faz uma tarefa por vez no app inteiro). */
export const activeResearch = { researchId: null, handle: null };
/** O Copiloto pede a vez: a pesquisa não começa lote novo enquanto houver pergunta esperando. */
let yieldTo = () => false;
export const setYield = (fn) => (yieldTo = fn);

const R = () => store.research;
export const researchById = (id) => R().list.find((r) => r.id === id) || null;
export const researchesOf = (threadId) => R().list.filter((r) => r.threadId === threadId);
const profileName = (key) => COMMERCIAL_PROFILES.find((p) => p.id === key)?.name || key;
const daysFrom = (iso, days) => new Date(Date.parse(iso) + days * DAY_MS).toISOString();

export function initResearch(db) {
  if (!db) return;
  watch(
    db.collection('pesquisas').orderBy('createdAt', 'desc').limit(200),
    (docs) => {
      R().list = docs;
      const first = !R().ready;
      R().ready = true;
      bus.emit('research');
      if (first) recoverResearch();
    },
    (state, message) => state === 'error' && bus.emit('notice', message),
  );
  watch(
    db.collection('supressoes-pessoas').orderBy('createdAt', 'desc').limit(1000),
    (docs) => {
      R().suppressed = new Set(docs.map((d) => d.id));
      R().suppressedFull = docs.length >= 1000;
    },
    (state, message) => state === 'error' && bus.emit('notice', message),
  );
}

// -----------------------------------------------------------------------------
// Identidades
// -----------------------------------------------------------------------------

export function normalizeIdentity(text) {
  return String(text || '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** SHA-256 com o prefixo do app (o banco é só do dono; o Prospector usa HMAC no servidor). */
export async function identityHash(text) {
  const bytes = new TextEncoder().encode(`prospector-claude|${text}`);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function isSuppressed(hashes) {
  const set = R().suppressed;
  if (hashes.some((h) => set.has(h))) return true;
  if (!R().suppressedFull) return false;
  // Lista maior que a janela assinada: confere cada um direto no banco.
  const found = await Promise.all(
    hashes.map((h) =>
      store.db
        .doc(`supressoes-pessoas/${h}`)
        .get()
        .then((s) => s.exists),
    ),
  );
  return found.some(Boolean);
}

// -----------------------------------------------------------------------------
// LIA
// -----------------------------------------------------------------------------

function neededCategories(c) {
  const needed = ['name'];
  if (c.roleTitle) needed.push('role_title');
  if (c.email) needed.push('work_email');
  if (c.profession) needed.push('profession');
  if (c.organization) needed.push('organization');
  if (c.city || c.uf) needed.push('location');
  return needed;
}

/** Versão da LIA em vigor que cobre a pessoa, ou null (guardada sem base para abordagem). */
export function coveringLiaVersion(candidate) {
  const lia = compliance().effective;
  if (lia.status !== 'approved' || !lia.version) return null;
  const content = lia.version.content;
  if (!content.dataSources.includes(candidate.sourceKind)) return null;
  return neededCategories(candidate).every((c) => content.dataCategories.includes(c))
    ? lia.version.version
    : null;
}

/** Abordável hoje: pessoa com a LIA gravada ainda em vigor, sem opt-out e dentro do prazo. */
export function approachable(item, now = Date.now()) {
  if (item.optedOut || Date.parse(item.retentionUntil) < now) return false;
  if (item.kind === 'organization') return true;
  const lia = compliance().effective;
  return (
    lia.status === 'approved' &&
    item.liaVersion !== null &&
    item.liaVersion === lia.version?.version
  );
}

// -----------------------------------------------------------------------------
// Criar e mudar
// -----------------------------------------------------------------------------

export const interpret = (text) => interpretResearchRequest(text, COMMERCIAL_PROFILES);

export function isRevision(text, research) {
  if (!research) return false;
  return (
    interpretResearchRevision(text, {
      requestedCount: research.requestedCount,
      terms: [research.criteria.profession, ...research.criteria.terms],
    }) !== null
  );
}

export async function startResearch({ threadId, request, interpretation }) {
  const open = R().list.filter((r) => OPEN.has(r.status) || r.status === 'paused').length;
  if (open >= MAX_OPEN_RESEARCH)
    throw new Error(
      `Já há ${MAX_OPEN_RESEARCH} pesquisas abertas. Conclua, pause ou cancele uma antes de começar outra.`,
    );
  const assumptions = [...interpretation.criteria.assumptions];
  const profileKey = interpretation.profileId || DEFAULT_COMMERCIAL_PROFILE_ID;
  if (!interpretation.profileId)
    assumptions.push(
      `Sem perfil comercial claro no pedido: ${profileName(profileKey)} (o perfil padrão).`,
    );
  const creditCap = creditCapFor(interpretation.requestedCount, null);
  const criteria = { ...interpretation.criteria, assumptions: assumptions.slice(0, 8) };
  const now = nowIso();
  const id = newId();
  const doc = {
    threadId,
    profileKey,
    profileName: profileName(profileKey),
    request: str(request, 1000),
    objective: interpretation.objective,
    audience: interpretation.audience,
    criteria,
    requestedCount: interpretation.requestedCount,
    foundCount: 0,
    status: 'queued',
    stopReason: null,
    plan: { queries: planResearch(criteria, creditCap) },
    progress: {
      batches: 0,
      queriesDone: 0,
      creditsUsed: 0,
      people: 0,
      organizations: 0,
      discarded: {},
      lastError: null,
    },
    revisions: [],
    version: 1,
    creditCap,
    promptVersion: PROMPT_VERSION,
    isDemo: false,
    createdAt: now,
    updatedAt: now,
    finishedAt: null,
    retentionUntil: daysFrom(now, RETENTION_DAYS),
  };
  await withRetry(() => store.db.doc(`pesquisas/${id}`).set(doc));
  record('pesquisa-pessoas.criada', {
    target: `${doc.requestedCount} ${doc.audience}`,
    targetId: id,
    summary: doc.objective,
  });
  setTimeout(pump, 50);
  return { research: { id, ...doc }, assumptions };
}

/** Aplica uma mudança pedida na conversa ("agora priorize SP", "mais 50", "pare"). */
export async function reviseResearch(research, text) {
  const intent = interpretResearchRevision(text, {
    requestedCount: research.requestedCount,
    terms: [research.criteria.profession, ...research.criteria.terms],
  });
  if (!intent) return null;
  const now = nowIso();
  const patch = { updatedAt: now };
  let changed = false;
  if (intent.cancel) {
    if (TERMINAL.has(research.status))
      return { research, change: 'A pesquisa já estava encerrada.', cancelled: false };
    if (activeResearch.researchId === research.id) activeResearch.handle?.cancel();
    Object.assign(patch, { status: 'cancelled', stopReason: 'cancelled', finishedAt: now });
    changed = true;
  } else {
    let criteria = research.criteria;
    let creditCap = research.creditCap;
    let requestedCount = research.requestedCount;
    if (intent.ufs || intent.priorityUfs) {
      criteria = {
        ...criteria,
        ...(intent.ufs ? { ufs: intent.ufs } : {}),
        ...(intent.priorityUfs ? { priorityUfs: intent.priorityUfs } : {}),
      };
      changed = true;
    }
    if (intent.requestedCount !== undefined) {
      requestedCount = Math.min(RESEARCH_MAX_COUNT, intent.requestedCount);
      const extra = creditCapFor(Math.max(1, requestedCount - research.foundCount), null);
      creditCap = Math.min(
        RESEARCH_MAX_CREDITS,
        Math.max(creditCap, research.progress.creditsUsed + extra),
      );
      changed = true;
    }
    const queries = replanResearch(research.plan.queries, criteria, creditCap);
    const hasPending = queries.some((q) => q.status === 'pending');
    const reopen =
      (intent.resume || intent.requestedCount !== undefined || changed) &&
      ['done', 'failed', 'paused'].includes(research.status) &&
      hasPending &&
      research.foundCount < requestedCount;
    if (intent.resume && !reopen && OPEN.has(research.status))
      return { research, change: 'A pesquisa já está rodando.', cancelled: false };
    Object.assign(patch, {
      criteria,
      creditCap,
      requestedCount,
      plan: { queries },
      ...(reopen ? { status: 'queued', stopReason: null, finishedAt: null } : {}),
    });
    changed = changed || reopen;
  }
  if (!changed) return { research, change: intent.change, cancelled: false };
  patch.version = research.version + 1;
  patch.revisions = [
    ...research.revisions,
    { at: now, request: str(text, 500), change: intent.change },
  ].slice(-30);
  await withRetry(() => store.db.doc(`pesquisas/${research.id}`).update(patch));
  record('pesquisa-pessoas.alterada', {
    target: research.audience,
    targetId: research.id,
    summary: intent.change,
  });
  setTimeout(pump, 50);
  return { research: { ...research, ...patch }, change: intent.change, cancelled: !!intent.cancel };
}

export async function setResearchStatus(research, action) {
  const now = nowIso();
  let patch;
  if (action === 'pause') {
    if (!OPEN.has(research.status)) return;
    if (activeResearch.researchId === research.id) activeResearch.handle?.cancel();
    patch = { status: 'paused' };
  } else if (action === 'resume') {
    if (research.status !== 'paused' && research.status !== 'failed') return;
    patch = { status: 'queued', finishedAt: null, stopReason: null };
  } else if (action === 'cancel') {
    if (TERMINAL.has(research.status)) return;
    if (activeResearch.researchId === research.id) activeResearch.handle?.cancel();
    patch = { status: 'cancelled', stopReason: 'cancelled', finishedAt: now };
  } else return;
  await withRetry(() =>
    store.db.doc(`pesquisas/${research.id}`).update({ ...patch, updatedAt: now }),
  );
  record(
    `pesquisa-pessoas.${action === 'pause' ? 'pausada' : action === 'resume' ? 'retomada' : 'cancelada'}`,
    {
      target: research.audience,
      targetId: research.id,
    },
  );
  setTimeout(pump, 50);
}

// -----------------------------------------------------------------------------
// Execução em lotes
// -----------------------------------------------------------------------------

function stopFor(research, progress, queries) {
  if (research.foundCount >= research.requestedCount) return 'count_reached';
  if (progress.creditsUsed >= research.creditCap) return 'credit_cap';
  if (!queries.some((q) => q.status === 'pending')) return 'sources_exhausted';
  return null;
}

/** Pesquisa marcada como rodando que não está neste app (fechado no meio) volta para a fila. */
async function recoverResearch() {
  for (const r of R().list) {
    if (r.status === 'running' && activeResearch.researchId !== r.id) {
      await withRetry(() =>
        store.db.doc(`pesquisas/${r.id}`).update({ status: 'queued', updatedAt: nowIso() }),
      ).catch(() => {});
    }
  }
  pump();
}

let pumpTimer = null;
/** Começa o próximo lote quando o motor está livre e ninguém do Copiloto está esperando. */
export function pump() {
  clearTimeout(pumpTimer);
  if (!store.db || !R().ready || activeResearch.researchId) return;
  const next = R()
    .list.filter((r) => OPEN.has(r.status))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0];
  if (!next) return;
  if (!canRun() || yieldTo()) {
    // Motor ocupado (investigação, Descobrir ou pergunta ao Copiloto) ou sem login: tenta depois.
    if (engine.status === 'ready') pumpTimer = setTimeout(pump, 15000);
    return;
  }
  runBatch(next).catch((error) => {
    activeResearch.researchId = null;
    activeResearch.handle = null;
    bus.emit('notice', `Pesquisa de pessoas: ${error?.code ? dbMessage(error) : error.message}`);
    bus.emit('research', 'active');
  });
}
bus.on('engine', () => setTimeout(pump, 500));

function sourceText(url, sources) {
  return sources.texts.get(urlKey(url))?.text || '';
}

const DIRECTORY = PROFESSIONAL_DIRECTORY_HOSTS;
const hostIn = (host, list) => list.some((d) => host === d || host.endsWith(`.${d}`));

async function runBatch(research) {
  const batch = nextBatch(research.plan.queries, BATCH_SIZE);
  if (!batch.length) return;
  activeResearch.researchId = research.id;
  await withRetry(() =>
    store.db.doc(`pesquisas/${research.id}`).update({ status: 'running', updatedAt: nowIso() }),
  );
  const handle = runClaude({
    task: 'pesquisa-pessoas',
    label: `pesquisando ${research.audience} (${batch.length} buscas)`,
    promptFile: PROMPT_FILE,
    systemPrompt: SYSTEM_PROMPT,
    userPrompt: buildUserPrompt({ criteria: research.criteria, queries: batch }),
    schema: SCHEMA,
    timeoutMs: BATCH_TIMEOUT_MS,
    // Diretórios profissionais: só o trecho da busca vale, a página não é aberta (KI-219).
    blockedHosts: [...DIRECTORY, ...PEOPLE_AGGREGATOR_HOSTS],
    context: { researchId: research.id },
  });
  activeResearch.handle = handle;
  bus.emit('research', 'active');
  const outcome = await handle.promise;
  try {
    await finishBatch(research.id, batch, outcome);
  } finally {
    activeResearch.researchId = null;
    activeResearch.handle = null;
    bus.emit('research', 'active');
    setTimeout(pump, 1500);
  }
}

async function finishBatch(researchId, batch, outcome) {
  const snap = await store.db.doc(`pesquisas/${researchId}`).get();
  if (!snap.exists) return;
  const research = { id: researchId, ...snap.data() };
  const progress = { ...research.progress, discarded: { ...research.progress.discarded } };
  const discard = (reason) => (progress.discarded[reason] = (progress.discarded[reason] || 0) + 1);
  const now = nowIso();
  if (outcome.status !== 'done' || !outcome.output) {
    // Cancelado por você (pausa ou cancelamento): o lote não conta; as consultas ficam pendentes.
    const canceled = outcome.status === 'canceled';
    const patch = { updatedAt: now };
    if (!canceled) {
      progress.lastError = str(outcome.error, 240);
      Object.assign(patch, { status: 'failed', progress, finishedAt: now });
    } else if (OPEN.has(research.status)) patch.status = 'paused';
    await withRetry(() => store.db.doc(`pesquisas/${researchId}`).update(patch));
    if (!canceled)
      record('pesquisa-pessoas.falhou', {
        target: research.audience,
        targetId: researchId,
        summary: progress.lastError,
      });
    return;
  }

  // Itens já guardados nesta pesquisa (deduplicação no lote) e a cobertura da LIA de agora.
  const keys = new Set();
  const byQuery = new Map(batch.map((q) => [q.index, { ...q, results: 0, added: 0 }]));
  let foundCount = research.foundCount;
  const sources = outcome.sources;
  for (const hit of outcome.output.hits || []) {
    const query = byQuery.get(Number(hit.queryIndex));
    if (!query) {
      discard('invalid');
      continue;
    }
    query.results = Math.min(50, query.results + 1);
    if (foundCount >= research.requestedCount) break;
    const url = str(hit.url, 500);
    let parsed;
    try {
      parsed = new URL(url);
    } catch {
      discard('invalid');
      continue;
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      discard('invalid');
      continue;
    }
    const key = urlKey(url);
    // A fonte tem de ter passado na pesquisa: página aberta ou endereço visto numa busca.
    if (!sources.opened.has(key) && !sources.seen.has(key)) {
      discard('invalid');
      continue;
    }
    // Trecho e título conferidos letra por letra no que o Claude Code recebeu.
    const page = sourceText(url, sources);
    const snippet = str(hit.snippet, 1200);
    const snippetOk = quoteFound(snippet, page) || quoteFound(snippet, sources.searchText);
    const title = str(hit.title, 300);
    const titleOk = title && (quoteFound(title, sources.searchText) || quoteFound(title, page));
    if (!snippetOk && !titleOk) {
      discard('invalid');
      continue;
    }
    // Diretório profissional: só o que a busca mostrou (o título); a página não conta.
    const directory = hostIn(hostOf(url), DIRECTORY);
    const extraction = extractCandidates(
      {
        url,
        title: titleOk ? title : '',
        snippet: snippetOk && !directory ? snippet : '',
        query: { index: query.index, uf: query.uf, city: query.city },
      },
      research.criteria,
      research.profileName || 'a oferta',
    );
    if (!extraction.candidates.length) {
      discard(extraction.discarded || 'no_name');
      continue;
    }
    for (const candidate of extraction.candidates) {
      if (foundCount >= research.requestedCount) break;
      if (!research.criteria.entityKinds.includes(candidate.kind)) continue;
      if (candidate.kind === 'person' && placeAsName(candidate.name)) {
        discard('no_name');
        continue;
      }
      const added = await addCandidate(research, candidate, query, keys, discard, foundCount + 1);
      if (added) {
        foundCount += 1;
        query.added = Math.min(50, query.added + 1);
        if (candidate.kind === 'person') progress.people += 1;
        else progress.organizations += 1;
      }
    }
  }

  // Consultas do lote: feitas (o Claude Code fez as buscas) com as contagens.
  const queries = research.plan.queries.map((q) =>
    byQuery.has(q.index) ? { ...byQuery.get(q.index), status: 'done' } : q,
  );
  progress.batches += 1;
  progress.queriesDone += batch.length;
  progress.creditsUsed += Math.max(batch.length, outcome.usage.searches || 0);
  progress.lastError = null;
  const stop =
    research.status === 'cancelled'
      ? 'cancelled'
      : stopFor({ ...research, foundCount }, progress, queries);
  const stillOpen = OPEN.has(research.status);
  const patch = {
    plan: { queries },
    progress,
    foundCount,
    updatedAt: now,
    lastUsage: outcome.usage,
    model: outcome.model,
  };
  if (stop && stillOpen)
    Object.assign(patch, { status: 'done', stopReason: stop, finishedAt: now });
  await withRetry(() => store.db.doc(`pesquisas/${researchId}`).update(patch));
  if (stop && stillOpen)
    record('pesquisa-pessoas.concluida', {
      actor: 'sistema',
      target: research.audience,
      targetId: researchId,
      summary: `${foundCount} de ${research.requestedCount}`,
    });
}

const UF_CODES = new Set(UF_INFO.map((u) => u.uf));
/**
 * Lugar lido como nome ("Clínica X | Campinas SP" vira a pessoa "Campinas SP" na regra do domínio):
 * nome terminado em sigla de estado ou igual a uma cidade conhecida não é pessoa (KI do doc 18).
 */
export function placeAsName(name) {
  const words = String(name || '')
    .trim()
    .split(/\s+/);
  if (words.length && UF_CODES.has(words.at(-1))) return true;
  const folded = normalizeIdentity(name);
  return UF_INFO.some(
    (u) =>
      normalizeIdentity(u.capital) === folded ||
      u.cities.some((c) => normalizeIdentity(c) === folded),
  );
}

async function addCandidate(research, candidate, query, keys, discard, rank) {
  const person = candidate.kind === 'person';
  const dedupeKey = await identityHash(
    person ? normalizeIdentity(candidate.identity) : `org|${normalizeIdentity(candidate.identity)}`,
  );
  if (keys.has(dedupeKey)) {
    discard('duplicate');
    return false;
  }
  keys.add(dedupeKey);
  const known = await store.db.doc(`identidades/${dedupeKey}`).get();
  if (known.exists) {
    discard(known.data().optedOut ? 'opted_out' : 'duplicate');
    return false;
  }
  // Supressão: a identidade e as variações (quem pediu opt-out não volta escrito de outro jeito) e
  // o e-mail; organização: identidade e e-mail.
  const hashes = [dedupeKey];
  for (const variant of person ? candidate.identityVariants : [])
    hashes.push(await identityHash(normalizeIdentity(variant)));
  if (candidate.email) hashes.push(await identityHash(`email:${candidate.email.toLowerCase()}`));
  if (await isSuppressed(hashes)) {
    discard('suppressed');
    return false;
  }
  const verifiedAt = nowIso();
  const liaVersion = person ? coveringLiaVersion(candidate) : null;
  const days = person && liaVersion === null ? UNCOVERED_RETENTION_DAYS : RETENTION_DAYS;
  const retentionUntil = new Date(
    Math.min(Date.parse(daysFrom(verifiedAt, days)), Date.parse(research.retentionUntil)),
  ).toISOString();
  const itemId = newId();
  const item = {
    kind: candidate.kind,
    name: candidate.name,
    profession: candidate.profession,
    roleTitle: candidate.roleTitle,
    organization: candidate.organization,
    city: candidate.city,
    uf: candidate.uf,
    website: candidate.website,
    profileUrl: null,
    publicEmail: candidate.email,
    publicPhone: candidate.phone,
    sourceUrl: candidate.sourceUrl,
    sourceHost: candidate.sourceHost,
    sourceKind: candidate.sourceKind,
    sourceQuote: candidate.sourceQuote,
    verifiedAt,
    audienceRole: candidate.audienceRole,
    segment: candidate.segment,
    fitReason: candidate.fitReason,
    roleBasis: candidate.roleBasis,
    locationBasis: candidate.locationBasis,
    queryIndex: query.index,
    rank,
    liaVersion,
    optedOut: false,
    retentionUntil,
    dedupeKey,
    suppressionHashes: hashes,
    legalBasis: person
      ? liaVersion === null
        ? 'Legítimo interesse sem LIA que cubra a fonte e os dados: guardado só para revisão.'
        : `Legítimo interesse (LIA v${liaVersion}).`
      : 'Dado público de organização.',
    isDemo: false,
    createdAt: verifiedAt,
  };
  await withRetry(() => store.db.doc(`pesquisas/${research.id}/achados/${itemId}`).set(item));
  await withRetry(() =>
    store.db.doc(`identidades/${dedupeKey}`).set({
      researchId: research.id,
      itemId,
      kind: candidate.kind,
      optedOut: false,
      createdAt: verifiedAt,
    }),
  );
  return true;
}

// -----------------------------------------------------------------------------
// Achados, opt-out e exportação
// -----------------------------------------------------------------------------

export function watchItems(researchId, onData, onState) {
  return watch(
    store.db.collection(`pesquisas/${researchId}/achados`).orderBy('rank', 'asc').limit(1000),
    onData,
    onState,
  );
}

/**
 * Opt-out pedido pela pessoa (ou registrado por você): vale na hora. Grava a supressão pela
 * identidade, variações e e-mail, apaga os canais do achado e marca a identidade como opt-out.
 */
export async function optOutItem(research, item, reason = '') {
  const now = nowIso();
  for (const hash of item.suppressionHashes || [item.dedupeKey]) {
    await withRetry(() =>
      store.db.doc(`supressoes-pessoas/${hash}`).set({
        researchId: research.id,
        kind: item.kind,
        reason: str(reason, 300) || 'Pediu para não ser contatada.',
        createdAt: now,
      }),
    );
  }
  await withRetry(() =>
    store.db.doc(`pesquisas/${research.id}/achados/${item.id}`).update({
      optedOut: true,
      optedOutAt: now,
      publicEmail: null,
      publicPhone: null,
      profileUrl: null,
    }),
  );
  await withRetry(() =>
    store.db.doc(`identidades/${item.dedupeKey}`).update({ optedOut: true }),
  ).catch(() => {});
  record('pesquisa-pessoas.opt-out', {
    target: item.kind === 'person' ? 'uma pessoa' : item.name,
    targetId: research.id,
    summary: reason,
  });
}

/** Apaga os achados com prazo vencido (você pede pelo botão; nada é apagado sozinho). */
export async function purgeExpired(research, items, now = Date.now()) {
  const expired = items.filter((i) => Date.parse(i.retentionUntil) < now);
  for (const item of expired) {
    await withRetry(() => store.db.doc(`pesquisas/${research.id}/achados/${item.id}`).delete());
  }
  if (expired.length)
    record('pesquisa-pessoas.vencidos-apagados', {
      target: research.audience,
      targetId: research.id,
      summary: `${expired.length} achado(s)`,
    });
  return expired.length;
}

export function breakdownOf(items) {
  return researchBreakdown(
    items.map((i) => ({
      kind: i.kind,
      uf: i.uf,
      segment: i.segment,
      audienceRole: i.audienceRole,
      locationBasis: i.locationBasis,
      optedOut: i.optedOut,
    })),
  );
}

// CSV no mesmo formato do Prospector (apps/web/src/lib/csv.ts): `;`, BOM, CRLF e proteção contra
// fórmula em planilha.
export const CSV_HEADER = [
  'tipo',
  'nome',
  'profissao',
  'cargo',
  'organizacao',
  'cidade',
  'uf',
  'local_conferido',
  'papel_para_o_perfil',
  'segmento',
  'por_que',
  'email_publico',
  'telefone_publico',
  'site',
  'perfil',
  'fonte',
  'trecho_da_fonte',
  'visto_na_fonte_em',
  'coberto_pela_lia',
  'lia_versao',
  'pode_abordar_com_aprovacao',
  'apagar_ate',
];

export function csvCell(value) {
  let text = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  text = text.replace(/,(?=[=+\-@])/g, ",'");
  return /[";,\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toCsv(rows) {
  // \uFEFF (marca de UTF-8) faz o Excel abrir os acentos certos.
  return `\uFEFF${rows.map((r) => r.map(csvCell).join(';')).join('\r\n')}\r\n`;
}

const LOCATION_LABELS = { quote: 'no trecho', query: 'só pela busca', none: 'não' };

/** AAAA-MM-DD no fuso deste computador (os horários são gravados em UTC). */
function localDate(iso) {
  const d = new Date(iso || '');
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('sv-SE');
}

export function researchCsv(items, labels) {
  const now = Date.now();
  const rows = [CSV_HEADER];
  for (const i of items.filter((x) => !x.optedOut && Date.parse(x.retentionUntil) >= now)) {
    rows.push([
      i.kind === 'person' ? 'pessoa' : 'organização',
      i.name,
      i.profession,
      i.roleTitle,
      i.organization,
      i.city,
      i.uf,
      LOCATION_LABELS[i.locationBasis] || '',
      labels.audience[i.audienceRole] || '',
      labels.segment[i.segment] || '',
      i.fitReason,
      i.publicEmail,
      i.publicPhone,
      i.website,
      i.profileUrl,
      i.sourceUrl,
      i.sourceQuote,
      localDate(i.verifiedAt),
      i.kind === 'person' ? (i.liaVersion === null ? 'não' : 'sim') : '',
      i.liaVersion ?? '',
      approachable(i, now) ? 'sim' : 'não',
      localDate(i.retentionUntil),
    ]);
  }
  return toCsv(rows);
}

/** Grava o CSV na pasta de trabalho do app (desktop) e devolve o caminho. */
export async function saveCsv(research, csv) {
  const fs = engine.desktop?.fs;
  if (!fs || !engine.workdir) return null;
  const dir = `${engine.workdir}\\exportacoes`;
  await fs.mkdir(dir, { recursive: true });
  const slug =
    normalizeIdentity(research.audience)
      .replace(/[^a-z0-9]+/g, '-')
      .slice(0, 40) || 'pesquisa';
  const path = `${dir}\\pesquisa-${slug}-${todayLocal()}.csv`;
  await fs.writeFile(path, csv, 'utf8');
  record('pesquisa-pessoas.exportada', {
    target: research.audience,
    targetId: research.id,
    summary: path,
  });
  return path;
}
