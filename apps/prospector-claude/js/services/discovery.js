// Descobrir (fatia A2, doc 18): pesquisas, empresas encontradas e monitoramentos.
// O Claude Code pesquisa e propõe; as regras do Prospector (packages/domain, em vendor/dominio.js)
// decidem datas, verificação, confiança, deduplicação e triagem. As telas só falam por aqui.
// Caminhos: descobertas/{id}, encontradas/{id}, monitoramentos/{id}.
import {
  DISCOVERY_DEPTH_LIMITS,
  DISCOVERY_MAX_QUANTITY,
  DiscoveryRequestInput,
  MONITOR_FREQUENCY_HOURS,
  MonitorInput,
  PartialDate,
  assessProspect,
  expansionEventIn,
  findCnpjsInText,
  findSameCompany,
  genericSegment,
  hostCategory,
  isValidCnpj,
  looksLikeInstruction,
  looksLikeJobTitle,
  nameFoundIn,
  nameMatchesHost,
  normalizeCnpj,
  onlyLegalForm,
  prospectDedupeKey,
  registryRetentionUntil,
  signalConfidence,
  signalFingerprintText,
  signalRecency,
  signalVerification,
  siteKey,
  stripAccents,
  supportedEventDate,
} from '../vendor/dominio.js';
import { record } from '../lib/audit.js';
import { hostOf, newId, nowIso, str, urlKey } from '../lib/dom.js';
import { canRun, engine, runClaude } from '../lib/engine.js';
import { sourceCheck } from '../lib/evidence.js';
import { bus, dbMessage, store, withRetry } from '../lib/store.js';
import {
  PROMPT_FILE,
  PROMPT_VERSION,
  SCHEMA,
  SYSTEM_PROMPT,
  buildUserPrompt,
} from '../prompts/descoberta-v1.js';
import { saveCompany, startAnalysis } from './companies.js';
import { discoveryStrategy } from './strategy.js';

export const TRIAGE_RUBRIC = 'discovery-triage/v1';

/**
 * Limites por profundidade. Buscas e empresas vêm do Prospector (DISCOVERY_DEPTH_LIMITS); as
 * páginas são mais, porque ler o site é o que o Claude Code faz melhor, e o tempo-limite protege
 * a assinatura.
 */
export const CLAUDE_LIMITS = {
  quick: { pages: 5, timeoutMs: 8 * 60 * 1000 },
  standard: { pages: 8, timeoutMs: 12 * 60 * 1000 },
  deep: { pages: 12, timeoutMs: 20 * 60 * 1000 },
};
const DEFAULT_QUANTITY = { quick: 10, standard: 15, deep: 25 };
const MAX_SOURCES = 12;
const MAX_SIGNALS = 20;
export const RADAR_DAYS = 30;

export const FAILURE_MESSAGES = {
  engine_unavailable:
    'O Claude Code não está pronto neste computador (veja Configurações > Motor). Nenhuma busca foi feita.',
  engine_busy:
    'O Claude Code já está fazendo outra tarefa. Espere ela terminar; uma tarefa por vez protege o seu computador e a sua assinatura.',
  ai_failed: 'O Claude Code não entregou o resultado desta vez. Tente de novo.',
  database_unavailable:
    'Não foi possível gravar no armazenamento do claude.ai. O que já foi encontrado pode não ter sido salvo; tente de novo.',
  interrupted:
    'A pesquisa parou no meio (app fechado ou recarregado) e não foi concluída. Pesquise de novo.',
  unexpected: 'Algo deu errado nesta pesquisa. Tente de novo.',
};

/** Pesquisa em andamento (o motor faz uma tarefa por vez no app inteiro). */
export const activeDiscovery = { runId: null, handle: null };

// -----------------------------------------------------------------------------
// Utilidades
// -----------------------------------------------------------------------------

const unique = (items) => [...new Set(items.filter(Boolean))];
const comparable = (text) =>
  ` ${stripAccents(String(text || ''))
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()} `;

/** O trecho aparece, letra por letra (sem acento, caixa e pontuação), no texto recebido? */
export function quoteFound(quote, text) {
  const q = comparable(quote).trim();
  return q.length >= 12 && comparable(text).includes(` ${q} `);
}

async function sha256(text) {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const validDate = (value) => (/^\d{4}-\d{2}-\d{2}$/.test(String(value || '')) ? value : null);
const validPartial = (value) => (PartialDate.safeParse(value).success ? value : null);
const httpUrl = (value) => {
  try {
    const u = new URL(String(value || '').trim());
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : null;
  } catch {
    return null;
  }
};

/** Pesquisa de pé no banco que não está rodando neste app (fechado no meio). */
/** Maior prazo de uma pesquisa (Aprofundada, 20 min) com folga: antes disso ela pode estar em
 * outra janela do app, e não é marcada como interrompida. */
const ORPHAN_AFTER_MS = 25 * 60 * 1000;
const isOrphan = (run, now = Date.now()) =>
  run.status === 'running' &&
  activeDiscovery.runId !== run.id &&
  now - new Date(run.startedAt || run.createdAt).getTime() > ORPHAN_AFTER_MS;

export function limitsFor(depth, quantity, monitor = null) {
  if (monitor) {
    return {
      maxSearches: monitor.maxSearches,
      maxPages: monitor.maxSearches + 2,
      maxProspects: monitor.maxProspects,
      timeoutMs: CLAUDE_LIMITS.quick.timeoutMs,
    };
  }
  const base = DISCOVERY_DEPTH_LIMITS[depth];
  return {
    maxSearches: base.maxSearches,
    maxPages: CLAUDE_LIMITS[depth].pages,
    maxProspects: Math.min(DISCOVERY_MAX_QUANTITY, Math.max(base.maxProspects, quantity || 0)),
    timeoutMs: CLAUDE_LIMITS[depth].timeoutMs,
  };
}

/** Erros do Zod em uma frase (as mensagens dos contratos já são em pt-BR). */
function zodMessage(error) {
  return error?.issues?.[0]?.message || 'Confira os campos do pedido.';
}

// -----------------------------------------------------------------------------
// Pedido entendido
// -----------------------------------------------------------------------------

function regionLabel(scope, cities, ufs) {
  if (scope === 'country') return 'Brasil';
  const place = cities.length ? cities.join(', ') : ufs.join(', ');
  const uf = cities.length && ufs.length ? ` (${ufs.join(', ')})` : '';
  return `${place}${uf}${scope === 'region' ? ' e região' : ''}`.slice(0, 120);
}

/**
 * Junta o que o Claude Code entendeu com os filtros da tela, como o Prospector faz
 * (`buildIntent`): a tela manda, quantidade e profundidade têm padrão, e o que foi preenchido
 * por padrão fica escrito para a pessoa ver.
 */
export function buildIntent(raw, options, depth, limits) {
  const out = raw && typeof raw === 'object' ? raw : {};
  const defaults = [];
  if (!options.depth) defaults.push('Profundidade: padrão.');
  const cities = options.city
    ? [options.city]
    : unique((out.cities || []).map((c) => str(c, 80))).slice(0, 10);
  const ufs = unique([options.uf, ...(out.ufs || [])]).slice(0, 5);
  let scope = ['city', 'region', 'state', 'country', 'unspecified'].includes(out.regionScope)
    ? out.regionScope
    : 'unspecified';
  if (options.city) scope = 'city';
  else if (cities.length && (scope === 'unspecified' || scope === 'country')) scope = 'city';
  else if (!cities.length && ufs.length && scope !== 'region') scope = 'state';
  if (!cities.length && !ufs.length) {
    scope = 'country';
    defaults.push('Região: o pedido não cita cidade nem estado; a busca vale para o Brasil.');
  }
  const asked = options.quantity ?? (Number.isInteger(out.quantity) ? out.quantity : null);
  const quantity = Math.max(1, Math.min(asked ?? DEFAULT_QUANTITY[depth], limits.maxProspects));
  if (asked === null) defaults.push(`Quantidade: até ${quantity} empresas (padrão).`);
  else if (asked > limits.maxProspects)
    defaults.push(`Quantidade: até ${quantity} empresas (limite desta profundidade).`);
  const segment = genericSegment(out.segment) ? null : str(out.segment, 120) || null;
  const terms = unique((out.segmentTerms || []).map((t) => str(t, 60))).filter(
    (t) => !genericSegment(t),
  );
  return {
    summary: str(out.summary, 300),
    segment,
    segmentTerms: (terms.length ? terms : segment ? [segment] : []).slice(0, 8),
    region: { scope, cities, ufs, label: regionLabel(scope, cities, ufs) },
    sizeHint: str(out.sizeHint, 80) || null,
    services: unique(out.services || []).slice(0, 3),
    signals: unique([...(options.signals || []), ...(out.signals || [])]).slice(0, 6),
    quantity,
    depth,
    constraints: (out.constraints || [])
      .map((c) => str(c, 160))
      .filter(Boolean)
      .slice(0, 6),
    defaultsApplied: defaults.slice(0, 8),
  };
}

// -----------------------------------------------------------------------------
// Resultado do Claude Code → candidatas conferidas
// -----------------------------------------------------------------------------

/** Páginas abertas do mesmo site (chave `siteKey`), com o texto que o Claude Code recebeu. */
function pagesOfSite(key, sources) {
  const pages = [];
  for (const page of (sources.texts || new Map()).values())
    if (siteKey(page.url) === key) pages.push(page);
  return pages;
}

/**
 * Confere uma empresa do resultado: fontes vistas ou abertas, site oficial que combina com o
 * nome, CNPJ escrito no próprio site, sinais com trecho e data sustentados. Devolve null quando
 * nada a sustenta. `discard` conta o que saiu, para a tela dizer.
 */
export function checkCompany(raw, ctx) {
  const { sources, runId, now, nowISO, discard } = ctx;
  const name = str(raw?.name, 160);
  if (
    name.length < 2 ||
    looksLikeJobTitle(name) ||
    onlyLegalForm(name) ||
    looksLikeInstruction(name)
  ) {
    discard.companies += 1;
    return null;
  }

  const kept = [];
  const addSource = (s, relationOverride) => {
    const url = httpUrl(s?.url);
    if (!url) return null;
    const existing = kept.find((k) => urlKey(k.url) === urlKey(url));
    if (existing) return existing;
    let check = sourceCheck(url, sources);
    // Não abriu (403, 404…), mas apareceu nos resultados da busca: vale como vista na busca.
    if (check === 'failed' && sources.seen.has(urlKey(url))) check = 'seen';
    if (check !== 'opened' && check !== 'seen') {
      discard.sources += 1;
      return null;
    }
    const snippet = str(s.snippet, 300);
    if (looksLikeInstruction(`${s.title || ''} ${snippet}`)) {
      discard.sources += 1;
      return null;
    }
    let relation = relationOverride || s.relation || 'mention';
    if (relation === 'official_site' && !siteKey(url))
      relation = hostCategory(hostOf(url) || '') === 'directory' ? 'directory' : 'mention';
    const source = {
      id: newId(),
      url,
      host: hostOf(url) || '',
      title: str(s.title, 300) || null,
      snippet,
      relation,
      publishedAt: validDate(s.publishedAt),
      check,
      provider: 'claude-code',
      capturedAt: nowISO,
      retentionUntil: registryRetentionUntil(nowISO),
      runId,
    };
    kept.push(source);
    return source;
  };
  for (const s of (raw.sources || []).slice(0, 8)) addSource(s);

  // Site oficial: endereço que serve como site (não guia nem rede) e combina com o nome, pelo
  // endereço ou pelo texto de uma página dele que o Claude Code abriu.
  let websiteUrl = httpUrl(raw.website);
  let key = websiteUrl ? siteKey(websiteUrl) : null;
  const sitePages = key ? pagesOfSite(key, sources) : [];
  const host = websiteUrl ? hostOf(websiteUrl) || '' : '';
  const nameOnSite = sitePages.some((p) => nameFoundIn(name, p.text));
  if (key && !(nameMatchesHost(name, host) || nameOnSite)) {
    websiteUrl = null;
    key = null;
  }
  const siteVerified = Boolean(
    key && sitePages.length && (nameOnSite || nameMatchesHost(name, host)),
  );
  if (key && sitePages.length) {
    const official = kept.find((k) => siteKey(k.url) === key);
    if (official) official.relation = 'official_site';
    else
      addSource(
        { url: sitePages[0].url, title: null, snippet: str(raw.description, 300) },
        'official_site',
      );
  }
  if (!kept.length) {
    discard.companies += 1;
    return null;
  }

  // CNPJ: só o escrito no próprio site, com dígitos conferidos e sem ser de terceiro.
  let cnpj = null;
  for (const page of sitePages) {
    const mention = findCnpjsInText(page.text).find((m) => !m.thirdParty);
    if (mention) {
      cnpj = mention.cnpj;
      break;
    }
  }
  if (!cnpj && raw.cnpj) {
    const digits = normalizeCnpj(String(raw.cnpj));
    if (isValidCnpj(digits) && sitePages.some((p) => normalizeCnpj(p.text).includes(digits)))
      cnpj = digits;
  }

  const signals = [];
  for (const sg of (raw.signals || []).slice(0, 8)) {
    const source =
      kept.find((k) => urlKey(k.url) === urlKey(sg.sourceUrl || '')) ||
      addSource({ url: sg.sourceUrl, title: null, snippet: sg.quote, relation: 'mention' });
    const quote = str(sg.quote, 300);
    if (!source || quote.length < 12 || looksLikeInstruction(quote)) {
      discard.signals += 1;
      continue;
    }
    if (sg.type === 'expansion' && !expansionEventIn(quote, now.getUTCFullYear())) {
      discard.signals += 1;
      continue;
    }
    const pageText = sources.texts?.get(urlKey(source.url))?.text || '';
    const literal =
      quoteFound(quote, pageText) ||
      quoteFound(quote, sources.searchText || '') ||
      quoteFound(quote, `${source.title || ''} ${source.snippet}`);
    // Trecho só visto na busca e não achado no que o Claude Code recebeu: vale como indício.
    const explicit = Boolean(sg.explicit) && (source.check === 'opened' || literal);
    const eventDate = supportedEventDate(
      validPartial(sg.eventDate),
      `${source.title || ''} ${quote}`,
    );
    const recency = signalRecency(eventDate, source.publishedAt, now);
    const assessment = { relation: source.relation, quoteVerified: true, explicit, recency };
    signals.push({
      id: newId(),
      sourceId: source.id,
      sourceUrl: source.url,
      type: sg.type,
      summary: str(sg.summary, 300) || quote,
      quote,
      quoteLiteral: literal,
      eventDate,
      eventDateDropped: Boolean(sg.eventDate && !eventDate),
      publishedAt: source.publishedAt,
      discoveredAt: nowISO,
      verification: signalVerification(assessment),
      confidence: signalConfidence(assessment),
      relevance: ['high', 'medium', 'low'].includes(sg.relevance) ? sg.relevance : 'low',
      relatedService: sg.service || null,
      rationale: str(sg.rationale, 400),
      recency,
      runId,
      fingerprint: '',
    });
  }

  return {
    displayName: name,
    siteKey: key,
    domain: key ? host : null,
    websiteUrl,
    segment: str(raw.segment, 120) || null,
    city: str(raw.city, 120) || null,
    uf: raw.uf || null,
    description: str(raw.description, 400) || null,
    cnpj,
    siteVerified,
    sources: kept,
    signals,
  };
}

/** Empresa do módulo Empresas que é a mesma (site, CNPJ ou nome e cidade). */
function linkedCompany(candidate) {
  const targets = store.companies.map((c) => ({
    id: c.id,
    name: c.name,
    siteKey: c.website ? siteKey(c.website) : null,
    city: c.city || null,
    uf: null,
    cnpj: c.cnpj || null,
  }));
  return findSameCompany(candidate, targets)?.target.id || null;
}

function triage(prospect, intent, now, strategy = null) {
  const official = prospect.sources.find((s) => s.relation === 'official_site') || null;
  const result = assessProspect({
    name: prospect.displayName,
    domain: prospect.domain,
    hasOfficialSite: Boolean(prospect.siteKey),
    siteVerified: prospect.siteVerified,
    officialSiteSourceId: official?.id || null,
    segment: prospect.segment,
    description: prospect.description,
    city: prospect.city,
    uf: prospect.uf,
    cnpj: prospect.cnpj,
    sources: prospect.sources.map((s) => ({ id: s.id, relation: s.relation })),
    signals: prospect.signals.map((s) => ({
      type: s.type,
      verification: s.verification,
      relevance: s.relevance,
      recency: s.recency,
      sourceId: s.sourceId,
      summary: s.summary,
    })),
    wanted: intent
      ? {
          segment: intent.segment,
          segmentTerms: intent.segmentTerms,
          cities: intent.region.cities,
          ufs: intent.region.ufs,
          signals: intent.signals,
        }
      : null,
    // ICP e modelo de score da Estratégia (A3): sem eles, a triagem usa os pesos padrão.
    icp: strategy?.triageIcp || null,
    scoring: strategy?.triageScoring || null,
    companyLifecycle: null,
    sizeBand: null,
    now,
  });
  return {
    priority: result.priority,
    priorityScore: result.priorityScore,
    confidence: result.confidence,
    assessment: result.assessment,
  };
}

/** Junta a candidata a uma empresa já encontrada antes (mesma pela regra de deduplicação). */
function merge(existing, c, runId, nowISO) {
  const sources = [...c.sources];
  for (const s of existing.sources || [])
    if (!sources.some((n) => urlKey(n.url) === urlKey(s.url))) sources.push(s);
  // Sinais novos apontam para a fonte nova; a antiga de mesmo endereço sai.
  const fingerprints = new Set(c.signals.map((s) => s.fingerprint));
  const signals = [
    ...c.signals,
    ...(existing.signals || []).filter((s) => !fingerprints.has(s.fingerprint)),
  ];
  const keepIds = new Set(sources.slice(0, MAX_SOURCES).map((s) => s.id));
  return {
    ...existing,
    displayName: existing.displayName || c.displayName,
    siteKey: existing.siteKey || c.siteKey,
    domain: existing.domain || c.domain,
    websiteUrl: existing.websiteUrl || c.websiteUrl,
    segment: existing.segment || c.segment,
    city: existing.city || c.city,
    uf: existing.uf || c.uf,
    description: c.description || existing.description,
    cnpj: existing.cnpj || c.cnpj,
    siteVerified: Boolean(existing.siteVerified || c.siteVerified),
    sources: sources.slice(0, MAX_SOURCES),
    signals: signals.filter((s) => keepIds.has(s.sourceId)).slice(0, MAX_SIGNALS),
    lastSeenAt: nowISO,
    lastRunId: runId,
    lastVerifiedAt: c.siteVerified ? nowISO : existing.lastVerifiedAt || null,
    updatedAt: nowISO,
  };
}

/**
 * Do resultado do Claude Code às empresas gravadas. Pura até a gravação: devolve os documentos
 * a gravar e o resumo da pesquisa.
 */
export async function buildProspects(
  output,
  outcomeSources,
  { runId, intent, known, now, strategy = null },
) {
  const nowISO = now.toISOString();
  const discard = { companies: 0, sources: 0, signals: 0 };
  const ctx = { sources: outcomeSources, runId, now, nowISO, discard };
  const candidates = (output?.companies || [])
    .slice(0, intent.quantity)
    .map((raw) => checkCompany(raw, ctx))
    .filter(Boolean);

  const pool = known.map((p) => ({
    id: p.id,
    name: p.displayName,
    siteKey: p.siteKey || null,
    city: p.city || null,
    uf: p.uf || null,
    cnpj: p.cnpj || null,
    doc: p,
  }));
  const touched = new Map();
  const runProspects = [];
  for (const c of candidates) {
    const match = findSameCompany(
      { name: c.displayName, siteKey: c.siteKey, city: c.city, uf: c.uf, cnpj: c.cnpj },
      pool,
    );
    const id = match ? match.target.id : newId();
    for (const s of c.signals)
      s.fingerprint = await sha256(
        signalFingerprintText({ prospectId: id, type: s.type, url: s.sourceUrl }),
      );
    // Mesmo acontecimento duas vezes na mesma empresa: fica uma.
    c.signals = c.signals.filter(
      (s, i, all) => all.findIndex((o) => o.fingerprint === s.fingerprint) === i,
    );
    const base = touched.get(id) || match?.target.doc || null;
    let doc;
    if (base) {
      doc = merge(base, c, runId, nowISO);
    } else {
      doc = {
        id,
        dedupeKey: prospectDedupeKey({
          name: c.displayName,
          siteKey: c.siteKey,
          city: c.city,
          uf: c.uf,
          cnpj: c.cnpj,
        }),
        ...c,
        companyId: null,
        status: 'new',
        dismissedReason: null,
        firstSeenAt: nowISO,
        lastSeenAt: nowISO,
        lastVerifiedAt: c.siteVerified ? nowISO : null,
        firstRunId: runId,
        lastRunId: runId,
        isDemo: false,
        createdAt: nowISO,
        updatedAt: nowISO,
      };
      pool.push({
        id,
        name: c.displayName,
        siteKey: c.siteKey,
        city: c.city,
        uf: c.uf,
        cnpj: c.cnpj,
        doc,
      });
    }
    doc.companyId =
      doc.companyId ||
      linkedCompany({
        name: doc.displayName,
        siteKey: doc.siteKey,
        city: doc.city,
        uf: doc.uf,
        cnpj: doc.cnpj,
      });
    Object.assign(doc, triage(doc, intent, now, strategy));
    const isNew = !match && !touched.has(id);
    touched.set(id, doc);
    if (!runProspects.some((r) => r.id === id)) runProspects.push({ id, isNew });
  }
  return { docs: [...touched.values()], runProspects, discard };
}

// -----------------------------------------------------------------------------
// Pesquisa
// -----------------------------------------------------------------------------

/**
 * Começa uma pesquisa. `trigger`: user | schedule | catch_up. Devolve o id da pesquisa, ou lança
 * erro com a mensagem para a tela (pedido inválido, motor ocupado).
 */
export async function startDiscovery({ request, options = {}, trigger = 'user', monitor = null }) {
  const parsed = DiscoveryRequestInput.safeParse({ request, ...options });
  if (!parsed.success) throw new Error(zodMessage(parsed.error));
  if (!canRun())
    throw new Error(
      engine.run ? FAILURE_MESSAGES.engine_busy : FAILURE_MESSAGES.engine_unavailable,
    );
  const input = parsed.data;
  const depth = monitor ? 'quick' : input.depth || 'standard';
  const limits = limitsFor(depth, input.quantity, monitor);
  const runId = newId();
  const nowISO = nowIso();
  const strategy = discoveryStrategy(input.icpId);
  const opts = {
    quantity: input.quantity,
    depth: monitor ? 'quick' : input.depth,
    uf: input.uf,
    city: input.city,
    signals: input.signals,
    icpId: input.icpId,
  };
  const doc = {
    request: input.request,
    options: opts,
    trigger,
    monitorId: monitor?.id || null,
    status: 'running',
    stage: 'searching',
    intent: null,
    limits: {
      maxSearches: limits.maxSearches,
      maxPages: limits.maxPages,
      maxProspects: limits.maxProspects,
    },
    progress: { searchesDone: 0, pagesRead: 0, prospects: 0, newProspects: 0, signals: 0 },
    partial: false,
    failureCode: null,
    error: '',
    notes: '',
    discarded: null,
    promptVersion: PROMPT_VERSION,
    triageRubric: TRIAGE_RUBRIC,
    model: store.config.model || 'padrão da conta',
    // Estratégia que orientou a triagem (versões nunca mudam: dá para saber o que valeu).
    icpId: strategy.icpId,
    icpVersionId: strategy.icpVersionId,
    icpName: strategy.icpName,
    offerId: strategy.offerId,
    offerName: strategy.offerName,
    scoringModelVersionId: strategy.scoringModelVersionId,
    prospectIds: [],
    newProspectIds: [],
    isDemo: false,
    createdAt: nowISO,
    startedAt: nowISO,
    finishedAt: null,
  };
  await withRetry(() => store.db.doc(`descobertas/${runId}`).set(doc));
  const known = store.prospects.map((p) => ({ name: p.displayName, domain: p.domain }));
  const handle = runClaude({
    task: 'descoberta',
    label: `pesquisando "${input.request.slice(0, 60)}"`,
    promptFile: PROMPT_FILE,
    systemPrompt: SYSTEM_PROMPT,
    userPrompt: buildUserPrompt({
      request: input.request,
      options: opts,
      limits,
      quantity: input.quantity,
      defaultQuantity: DEFAULT_QUANTITY[depth],
      known,
    }),
    schema: SCHEMA,
    timeoutMs: limits.timeoutMs,
    context: { runId },
  });
  Object.assign(activeDiscovery, { runId, handle });
  bus.emit('discovery', 'active');
  record('descoberta.iniciada', {
    actor: trigger === 'user' ? 'voce' : 'sistema',
    target: input.request.slice(0, 160),
    targetId: runId,
    summary: monitor ? `Monitoramento "${monitor.name}"` : '',
  });
  handle.promise.then((outcome) =>
    finishDiscovery(runId, { ...doc, id: runId }, outcome, depth, limits, strategy),
  );
  return runId;
}

export function cancelDiscovery() {
  activeDiscovery.handle?.cancel();
}

async function finishDiscovery(runId, run, outcome, depth, limits, strategy = null) {
  const path = `descobertas/${runId}`;
  const now = new Date();
  const update = {
    finishedAt: now.toISOString(),
    stage: 'done',
    model: outcome.model,
    usage: outcome.usage,
    trail: outcome.trail,
    progress: {
      ...run.progress,
      searchesDone: outcome.usage.searches,
      pagesRead: outcome.usage.pagesOpened,
    },
  };
  let action = 'descoberta.concluida';
  let summary = '';
  try {
    if (outcome.status === 'canceled') {
      Object.assign(update, { status: 'cancelled', partial: true });
      action = 'descoberta.cancelada';
    } else if (outcome.status !== 'done' || !outcome.output) {
      Object.assign(update, {
        status: 'failed',
        failureCode: 'ai_failed',
        error: outcome.error || FAILURE_MESSAGES.ai_failed,
        errorDetail: str(outcome.errorDetail, 1500),
      });
      action = 'descoberta.falhou';
      summary = update.error;
    } else {
      const intent = buildIntent(outcome.output.intent, run.options, depth, limits);
      const { docs, runProspects, discard } = await buildProspects(
        outcome.output,
        outcome.sources,
        { runId, intent, known: store.prospects, now, strategy },
      );
      for (const d of docs) await withRetry(() => store.db.doc(`encontradas/${d.id}`).set(d));
      const newIds = runProspects.filter((r) => r.isNew).map((r) => r.id);
      Object.assign(update, {
        status: 'completed',
        intent,
        notes: str(outcome.output.notes, 600),
        discarded: discard,
        prospectIds: runProspects.map((r) => r.id),
        newProspectIds: newIds,
        progress: {
          ...update.progress,
          prospects: runProspects.length,
          newProspects: newIds.length,
          signals: docs.reduce((n, d) => n + d.signals.filter((s) => s.runId === runId).length, 0),
        },
      });
      summary = `${runProspects.length} empresa(s), ${newIds.length} nova(s).`;
    }
    await withRetry(() => store.db.doc(path).update(update));
  } catch (error) {
    const message = error?.code ? dbMessage(error) : FAILURE_MESSAGES.unexpected;
    action = 'descoberta.falhou';
    summary = message;
    try {
      await store.db.doc(path).update({
        ...update,
        status: 'failed',
        failureCode: error?.code ? 'database_unavailable' : 'unexpected',
        error: message,
        errorDetail: str(error?.message, 600),
      });
    } catch {
      bus.emit('notice', `A pesquisa terminou, mas não foi salva: ${message}`);
    }
  }
  record(action, {
    actor: action === 'descoberta.concluida' ? 'claude' : 'sistema',
    target: run.request.slice(0, 160),
    targetId: runId,
    summary,
  });
  Object.assign(activeDiscovery, { runId: null, handle: null });
  bus.emit('discovery', 'active');
  if (run.monitorId) await afterMonitorRun(run.monitorId, runId);
}

/** Pesquisas que ficaram "pesquisando" com o app fechado no meio viram falha "interrompida". */
export async function recoverInterrupted() {
  for (const run of store.runs.filter((r) => isOrphan(r))) {
    try {
      await withRetry(() =>
        store.db.doc(`descobertas/${run.id}`).update({
          status: 'failed',
          failureCode: 'interrupted',
          error: FAILURE_MESSAGES.interrupted,
          finishedAt: nowIso(),
        }),
      );
    } catch {
      // tenta de novo na próxima abertura
    }
  }
}

// -----------------------------------------------------------------------------
// Decisões sobre empresas encontradas
// -----------------------------------------------------------------------------

export async function decideProspect(prospect, status, reason = '') {
  const body = {
    status,
    dismissedReason: status === 'dismissed' ? str(reason, 200) || null : null,
    updatedAt: nowIso(),
  };
  await withRetry(() => store.db.doc(`encontradas/${prospect.id}`).update(body));
  const action =
    status === 'saved'
      ? 'encontrada.salva'
      : status === 'dismissed'
        ? 'encontrada.ignorada'
        : 'encontrada.reaberta';
  record(action, {
    target: prospect.displayName,
    targetId: prospect.id,
    summary: body.dismissedReason || '',
  });
}

/** Observação que vai para a empresa nova em Empresas (é dado para a investigação, não fato). */
function discoveryNote(prospect) {
  const signals = (prospect.signals || [])
    .slice()
    .sort((a, b) => b.confidence - a.confidence)
    .slice(0, 3)
    .map((s) => `${s.summary} (${s.sourceUrl})`);
  return [
    `Encontrada no Descobrir em ${new Date(prospect.firstSeenAt).toLocaleDateString('pt-BR')}.`,
    prospect.description ? `Resumo: ${prospect.description}` : '',
    signals.length ? `Sinais: ${signals.join('; ')}` : '',
  ]
    .filter(Boolean)
    .join(' ')
    .slice(0, 800);
}

/**
 * "Analisar empresa": cria (ou liga) a empresa em Empresas e começa a investigação quando o
 * motor está livre. O site só vai junto se foi conferido. Devolve { companyId, started }.
 */
export async function analyzeProspect(prospect) {
  let companyId = prospect.companyId;
  if (!companyId || !store.companies.some((c) => c.id === companyId)) {
    companyId = await saveCompany({
      name: prospect.displayName,
      website: prospect.siteVerified ? prospect.websiteUrl : '',
      city: [prospect.city, prospect.uf].filter(Boolean).join(' - '),
      notes: discoveryNote(prospect),
    });
  }
  await withRetry(() =>
    store.db
      .doc(`encontradas/${prospect.id}`)
      .update({ status: 'investigating', companyId, updatedAt: nowIso() }),
  );
  record('encontrada.analisada', {
    target: prospect.displayName,
    targetId: prospect.id,
    summary: 'Levada para Empresas.',
  });
  let started = false;
  if (canRun()) {
    const company = (await store.db.doc(`empresas/${companyId}`).get()).data();
    await startAnalysis({ id: companyId, ...company }, null);
    started = true;
  }
  return { companyId, started };
}

// -----------------------------------------------------------------------------
// Listas (as telas leem daqui)
// -----------------------------------------------------------------------------

const PRIORITY_ORDER = { high: 0, medium: 1, low: 2, insufficient: 3 };

export function sortProspects(list) {
  return list
    .slice()
    .sort(
      (a, b) =>
        PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority] ||
        (b.priorityScore ?? -1) - (a.priorityScore ?? -1) ||
        String(b.lastSeenAt).localeCompare(String(a.lastSeenAt)),
    );
}

/** Oportunidades: novas ou salvas, com prioridade alta ou média (como no Prospector). */
export function opportunities() {
  return sortProspects(
    store.prospects.filter(
      (p) =>
        (p.status === 'new' || p.status === 'saved') &&
        (p.priority === 'high' || p.priority === 'medium'),
    ),
  );
}

/** Sinais encontrados nos últimos 30 dias, mais fortes primeiro. */
export function radarSignals(limit = 8) {
  const since = Date.now() - RADAR_DAYS * 86400000;
  return store.prospects
    .filter((p) => p.status !== 'dismissed')
    .flatMap((p) => (p.signals || []).map((s) => ({ ...s, prospect: p })))
    .filter((s) => new Date(s.discoveredAt).getTime() >= since)
    .sort(
      (a, b) =>
        b.confidence - a.confidence || String(b.discoveredAt).localeCompare(String(a.discoveredAt)),
    )
    .slice(0, limit);
}

export const prospectById = (id) => store.prospects.find((p) => p.id === id) || null;
export const runById = (id) => store.runs.find((r) => r.id === id) || null;
export const sourceOf = (prospect, signal) =>
  (prospect.sources || []).find((s) => s.id === signal.sourceId) || null;

// -----------------------------------------------------------------------------
// Monitoramentos
// -----------------------------------------------------------------------------

export async function saveMonitor({ id, ...draft }) {
  const parsed = MonitorInput.safeParse(draft);
  if (!parsed.success) throw new Error(zodMessage(parsed.error));
  const body = { ...parsed.data, updatedAt: nowIso() };
  if (id) {
    await withRetry(() => store.db.doc(`monitoramentos/${id}`).update(body));
    record('monitoramento.editado', { target: body.name, targetId: id });
    return id;
  }
  const monitorId = newId();
  const now = Date.now();
  await withRetry(() =>
    store.db.doc(`monitoramentos/${monitorId}`).set({
      ...body,
      status: 'active',
      nextRunAt: new Date(now + MONITOR_FREQUENCY_HOURS[body.frequency] * 3600000).toISOString(),
      lastRunAt: null,
      lastRunId: null,
      missedRuns: 0,
      isDemo: false,
      createdAt: nowIso(),
    }),
  );
  record('monitoramento.criado', { target: body.name, targetId: monitorId });
  return monitorId;
}

export async function setMonitorStatus(monitor, status) {
  const body = { status, updatedAt: nowIso() };
  if (status === 'active')
    body.nextRunAt = new Date(
      Date.now() + MONITOR_FREQUENCY_HOURS[monitor.frequency] * 3600000,
    ).toISOString();
  await withRetry(() => store.db.doc(`monitoramentos/${monitor.id}`).update(body));
  const action = {
    active: 'monitoramento.retomado',
    paused: 'monitoramento.pausado',
    archived: 'monitoramento.arquivado',
  }[status];
  record(action, { target: monitor.name, targetId: monitor.id });
}

/** "Rodar agora": uma pesquisa comum com o pedido e os limites do monitoramento. */
export function runMonitorNow(monitor) {
  return startDiscovery({
    request: monitor.request,
    options: { quantity: monitor.maxProspects },
    trigger: 'user',
    monitor,
  });
}

async function afterMonitorRun(monitorId, runId) {
  const monitor = store.monitors.find((m) => m.id === monitorId);
  if (!monitor) return;
  const now = Date.now();
  try {
    await withRetry(() =>
      store.db.doc(`monitoramentos/${monitorId}`).update({
        lastRunAt: new Date(now).toISOString(),
        lastRunId: runId,
        nextRunAt: new Date(
          now + MONITOR_FREQUENCY_HOURS[monitor.frequency] * 3600000,
        ).toISOString(),
        updatedAt: nowIso(),
      }),
    );
  } catch {
    // a agenda confere de novo no próximo minuto
  }
}

let schedulerTimer = null;
/**
 * Agenda dos monitoramentos: enquanto o app está aberto, confere a cada minuto. Roda um
 * monitoramento vencido por vez, só com o motor livre. Execuções perdidas com o app fechado
 * viram uma só, marcada como recuperação (como no Prospector).
 */
export function startScheduler() {
  if (schedulerTimer) return;
  const tick = async () => {
    if (!store.discoveryReady) return;
    await recoverInterrupted();
    if (!canRun() || activeDiscovery.runId) return;
    const now = Date.now();
    const due = store.monitors
      .filter((m) => m.status === 'active' && m.nextRunAt && Date.parse(m.nextRunAt) <= now)
      .sort((a, b) => String(a.nextRunAt).localeCompare(String(b.nextRunAt)))[0];
    if (!due) return;
    const period = MONITOR_FREQUENCY_HOURS[due.frequency] * 3600000;
    const missed = Math.max(0, Math.floor((now - Date.parse(due.nextRunAt)) / period));
    try {
      if (missed > 0)
        await withRetry(() =>
          store.db
            .doc(`monitoramentos/${due.id}`)
            .update({ missedRuns: (due.missedRuns || 0) + missed, updatedAt: nowIso() }),
        );
      await startDiscovery({
        request: due.request,
        options: { quantity: due.maxProspects },
        trigger: missed > 0 ? 'catch_up' : 'schedule',
        monitor: due,
      });
    } catch (error) {
      // Não conseguiu começar: tenta de novo daqui a uma hora, sem insistir a cada minuto.
      await store.db
        .doc(`monitoramentos/${due.id}`)
        .update({ nextRunAt: new Date(now + 3600000).toISOString(), updatedAt: nowIso() })
        .catch(() => {});
      bus.emit('notice', `Monitoramento "${due.name}" não rodou: ${error.message}`);
    }
  };
  schedulerTimer = setInterval(tick, 60000);
  setTimeout(tick, 15000);
}
