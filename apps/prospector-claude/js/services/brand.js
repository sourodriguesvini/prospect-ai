// Capturas e auditoria visual da marca (A8; ADR-0015 do Prospector, ADR-0022 do artefato).
// Caminho: empresas/{id}/marcas/{id}. As imagens ficam só neste computador, na pasta de trabalho
// (capturas/<empresa>/<captura>); o banco guarda as medições, a rubrica, os achados conferidos e o
// caminho da pasta. Fluxo: robots.txt → captura (auxiliar em PowerShell, lib/marca-ps1.js) →
// robots.txt de cada endereço por onde a página passou → decisões do site (noai, noimageai,
// reserva de TDM, noarchive, tela anti-robô) → auditoria pelo Claude Code, que só lê as
// imagens desta captura → conferência pelo app (critério da rubrica, imagens abertas, medições
// citadas, afirmações proibidas) → achados como inferências com confiança calculada aqui.
import { record } from '../lib/audit.js';
import { newId, nowIso, str } from '../lib/dom.js';
import { canRun, engine, folderRule, runClaude } from '../lib/engine.js';
import { METRICS_SCRIPT } from '../lib/marca-medicoes.js';
import { MARCA_PS1 } from '../lib/marca-ps1.js';
import { robotsDecision } from '../lib/robots.js';
import { bus, dbMessage, store, watch, withRetry } from '../lib/store.js';
import {
  PROMPT_FILE,
  PROMPT_VERSION,
  SCHEMA,
  SYSTEM_PROMPT,
  buildUserPrompt,
} from '../prompts/marca-v1.js';
import {
  BrandMetrics,
  CAPTURE_MAX_HEIGHT,
  FINDING_NATURE_LABELS,
  RESTRICTED_WEB_HOSTS,
  VisualAuditOutput,
  forbiddenAssertion,
  metricLines,
  visualRubric,
} from '../vendor/dominio.js';
import { latestDoneAnalysis } from './companies.js';
import { snapshot } from './strategy.js';

export { FINDING_NATURE_LABELS, PROMPT_VERSION };

const POWERSHELL = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe';
const ROBOTS_TIMEOUT_MS = 60_000;
const CAPTURE_TIMEOUT_MS = 4 * 60_000;
const AUDIT_TIMEOUT_MS = 10 * 60_000;
const ENGINE_WAIT_MS = 20 * 60_000;
const MAX_METRICS = 30;
const MAX_CONTEXT = 10;
/** Fonte "site da própria empresa" (company_owned) da política de evidências do Prospector. */
const SITE_RELIABILITY = 0.85;
const INFERENCE_MAX = 0.9;
const FACTOR_MIN = 0.5;
const FACTOR_MAX = 0.9;
export const BRAND_VALID_DAYS = 180;
const FOOTER_MAX_HEIGHT = 1200;
/** Ids que entram no caminho da pasta: nada de barra, ponto ou espaço. */
const SAFE_ID = /^[A-Za-z0-9-]{1,64}$/;
const SHOT_FILE = /^[a-z0-9-]+\.jpg$/i;

export const PHASE_LABELS = {
  robots: 'Conferindo o robots.txt do site',
  capture: 'Abrindo o site no computador e no celular (navegador sem janela)',
  waiting: 'Esperando o Claude Code terminar outra tarefa',
  audit: 'O Claude Code está olhando as capturas',
  saving: 'Conferindo e salvando',
};

export const FAILURE_MESSAGES = {
  no_site: 'Cadastre o site da empresa para capturar a marca.',
  not_windows: 'A captura da marca usa o PowerShell do Windows e só funciona no Windows.',
  robots_disallowed:
    'O robots.txt do site não permite a leitura pelo Prospector. Nada foi capturado.',
  robots_unreachable:
    'Não deu para ler o robots.txt do site (fora do ar ou recusado). Pela regra, sem robots.txt legível nada é capturado.',
  blocked_private:
    'O endereço do site aponta para uma rede interna ou não existe; a captura foi recusada.',
  blocked_restricted:
    'Rede social ou serviço com termos restritos não é capturado. Cadastre o site próprio da empresa.',
  browser_missing: 'Nenhum Microsoft Edge ou Google Chrome foi encontrado neste computador.',
  browser_failed: 'O navegador não abriu para a captura. Tente de novo.',
  unavailable: 'O site não abriu a tempo ou recusou a visita.',
  http_error: 'O site respondeu com erro.',
  unsupported_content: 'O endereço não é uma página da web.',
  access_denied:
    'O site pede para não ser usado por IA (noai ou noimageai). As capturas foram apagadas e nada foi auditado.',
  tdm_reserved:
    'O site reserva os direitos de mineração de texto e dados (TDM). Pela regra conservadora do app, as capturas foram apagadas e nada foi auditado.',
  bot_challenge:
    'O site mostrou uma tela anti-robô no lugar da página; isso não é a marca. As capturas foram apagadas.',
  redirect_disallowed:
    'O site redirecionou para outro endereço cujo robots.txt não permite a leitura. As capturas foram apagadas.',
  helper:
    'O auxiliar da captura não respondeu como esperado. Tente de novo; se repetir, feche e abra o app.',
  helper_timeout: 'A captura passou do prazo (cerca de 4 minutos) e foi interrompida.',
  bad_id: 'O identificador desta empresa não serve para nome de pasta; a captura não foi feita.',
  engine_busy:
    'O Claude Code ficou ocupado por muito tempo com outra tarefa. Tente de novo depois.',
  metrics: 'A página abriu, mas as medições vieram fora do formato esperado.',
  no_findings:
    'A auditoria terminou sem achado que se sustentasse nas capturas e nas medições (veja os descartes).',
};

/** Captura em andamento (uma por vez no app inteiro). */
export const activeBrand = {
  companyId: null,
  brandId: null,
  phase: '',
  startedAt: 0,
  detail: '',
  canceled: false,
  proc: null,
  handle: null,
};

const changed = () => bus.emit('brand');

export function watchBrands(companyId, onData, onState) {
  return watch(
    store.db.collection(`empresas/${companyId}/marcas`).orderBy('createdAt', 'desc').limit(20),
    onData,
    onState,
  );
}

/** A última auditoria concluída da empresa (ou null). */
export async function latestBrand(companyId) {
  if (!store.db) return null;
  const snap = await store.db
    .collection(`empresas/${companyId}/marcas`)
    .orderBy('createdAt', 'desc')
    .limit(10)
    .get();
  return snap.docs.map((d) => ({ id: d.id, ...d.data() })).find((b) => b.status === 'done') || null;
}

// ---------------------------------------------------------------------------------------------
// Por que não dá para capturar agora
// ---------------------------------------------------------------------------------------------

let platform = '';

/** Motivo (texto) para o botão ficar desligado, ou null. */
export function brandBlocked(company) {
  if (!company?.website) return FAILURE_MESSAGES.no_site;
  if (!SAFE_ID.test(String(company.id || ''))) return FAILURE_MESSAGES.bad_id;
  if (engine.status === 'not-desktop' || !engine.desktop?.fs)
    return 'A captura da marca só funciona no app instalado no computador.';
  if (platform && platform !== 'win32') return FAILURE_MESSAGES.not_windows;
  if (activeBrand.companyId)
    return activeBrand.companyId === company.id
      ? 'A captura desta empresa está em andamento.'
      : 'Já há uma captura de marca em andamento em outra empresa.';
  if (engine.status !== 'ready')
    return engine.status === 'checking'
      ? 'Conferindo o Claude Code…'
      : 'Resolva o aviso do motor (no alto da tela) para auditar a marca.';
  return null;
}

// ---------------------------------------------------------------------------------------------
// O auxiliar (PowerShell)
// ---------------------------------------------------------------------------------------------

function toBase64(text) {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

function fromBase64(text) {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

async function helperDir() {
  const home = engine.home || (await engine.desktop.os.homedir());
  return `${home.replace(/[\\/]+$/, '')}\\AppData\\Local\\Prospector-Claude\\marca`;
}

/**
 * Roda o auxiliar com um pedido (entrada padrão, em base64); a resposta volta em base64.
 * `track: false` para a limpeza, que precisa terminar mesmo depois de um cancelamento.
 */
async function runHelper(request, timeoutMs, { track = true } = {}) {
  const d = engine.desktop;
  const dir = await helperDir();
  await d.fs.mkdir(dir, { recursive: true });
  const script = `${dir}\\marca.ps1`;
  // Com BOM: o Windows PowerShell 5.1 lê script sem BOM na página de código antiga.
  await d.fs.writeFile(script, `\uFEFF${MARCA_PS1}`, 'utf8');
  const exe = (await d.fs.exists(POWERSHELL).catch(() => false)) ? POWERSHELL : 'powershell.exe';
  return new Promise((resolve, reject) => {
    let out = '';
    let done = false;
    const proc = d.childProcess.spawn(
      exe,
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script],
      { cwd: dir },
    );
    if (track) activeBrand.proc = proc;
    const finish = (fn) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (track) activeBrand.proc = null;
      fn();
    };
    const settle = () =>
      finish(() => {
        if (track && activeBrand.canceled) return reject(new Error('cancelado'));
        const token = out.trim().split(/\s+/).pop() || '';
        try {
          resolve(JSON.parse(fromBase64(token)));
        } catch {
          reject(new Error('resposta'));
        }
      });
    const timer = setTimeout(
      () =>
        finish(() => {
          proc.kill().catch(() => {});
          reject(new Error('prazo'));
        }),
      timeoutMs,
    );
    proc.stdout.on('data', (chunk) => {
      if (out.length < 4_000_000) out += chunk;
    });
    proc.stderr.on('data', () => {});
    proc.on('error', (error) => finish(() => reject(error)));
    proc.on('close', settle);
    proc.on('exit', () => setTimeout(settle, 1500));
    proc.stdin
      .write(toBase64(JSON.stringify(request)))
      .then(() => proc.stdin.end())
      .catch((error) => finish(() => reject(error)));
  });
}

// ---------------------------------------------------------------------------------------------
// Regras do site (cópia das do leitor do Prospector, packages/integrations/src/web/html.ts)
// ---------------------------------------------------------------------------------------------

const ROBOTS_META_NAME = 'prospector';
const TDM_RESERVATION = 'tdm-reservation';

/** Diretivas do cabeçalho `X-Robots-Tag` que valem para todos ou para o Prospector. */
export function headerDirectives(value) {
  if (!value) return [];
  return String(value)
    .split(/,(?=\s*[a-z-]+\s*:)|\n/i)
    .flatMap((part) => {
      const scoped = /^\s*([a-z0-9_-]+)\s*:\s*(.*)$/i.exec(part);
      if (
        scoped &&
        !/^(noai|noindex|none|noarchive|nofollow|noimageai|nosnippet)$/i.test(scoped[1] || '')
      ) {
        return (scoped[1] || '').toLowerCase() === ROBOTS_META_NAME
          ? (scoped[2] || '').split(',')
          : [];
      }
      return part.split(',');
    })
    .map((directive) => directive.trim().toLowerCase())
    .filter(Boolean);
}

/** Diretivas das metas `robots`, `prospector` e `tdm-reservation` que a página declara. */
export function metaDirectives(metas) {
  const out = [];
  for (const [name, content] of Array.isArray(metas) ? metas : []) {
    const key = String(name || '').toLowerCase();
    const value = String(content || '');
    if (key === 'robots' || key === ROBOTS_META_NAME)
      out.push(
        ...value
          .toLowerCase()
          .split(',')
          .map((v) => v.trim())
          .filter(Boolean),
      );
    if (key === TDM_RESERVATION && value.trim() === '1') out.push(TDM_RESERVATION);
  }
  return out;
}

const CHALLENGE_TITLE =
  /^(just a moment|attention required|client challenge|checking your browser|verifying you are human|verify you are human|human verification|security check|are you a robot|robot or human|pardon our interruption|access denied|access to this page has been denied|request rejected|ddos-guard|ddos protection|one more step|captcha|um momento|verificando se voce e humano|verificacao de seguranca|acesso negado)[\s.!?…]*([|:–—-].*)?$/;
const CHALLENGE_TEXT =
  /(enable javascript and cookies to continue|checking if the site connection is secure|verify you are human by completing|needs to review the security of your connection|please complete the security check|please enable js and disable any ad blocker|press (and|&) hold to confirm you are a human|verifique que voce e humano|confirme que voce e humano)/;

const folded = (value) =>
  String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

/** Tela anti-robô (Cloudflare, Akamai, DDoS-Guard…) no lugar do site. */
export function looksLikeBotChallenge({ title, text }) {
  if (CHALLENGE_TITLE.test(folded(title))) return true;
  const body = folded(text);
  return body.length > 0 && body.length <= 1500 && CHALLENGE_TEXT.test(body);
}

/**
 * Decisões sobre a página capturada: `failure` quando ela não pode ser usada; `noArchive` quando o
 * site pede para não guardar cópia (as imagens vão ao Claude só para a auditoria e são apagadas).
 * `noai` e `noimageai` recusam o uso por IA; a reserva de TDM (meta, cabeçalho) também recusa,
 * pela leitura conservadora do art. 4º da Diretiva (UE) 2019/790 (a lei brasileira não trata do
 * assunto; ver o ADR-0022, item 15).
 */
export function pageDecision(view) {
  if (!view || view.failure) return { failure: view?.failure || 'unavailable' };
  const status = Number(view.status) || 0;
  if (status >= 400 || status === 0) return { failure: 'http_error', status };
  if (!/html/i.test(String(view.mime || ''))) return { failure: 'unsupported_content' };
  const directives = [...headerDirectives(view.robotsHeader), ...metaDirectives(view.facts?.metas)];
  if (directives.includes('noai') || directives.includes('noimageai'))
    return { failure: 'access_denied' };
  if (directives.includes(TDM_RESERVATION) || String(view.tdmHeader || '').trim() === '1')
    return { failure: 'tdm_reserved' };
  if (
    looksLikeBotChallenge({ title: view.facts?.title, text: view.facts?.text }) ||
    looksLikeBotChallenge({ title: view.metrics?.title })
  )
    return { failure: 'bot_challenge' };
  const noArchive = directives.some((d) => d === 'noarchive' || d === 'none');
  return { failure: null, noArchive };
}

// ---------------------------------------------------------------------------------------------
// Medições, rubrica e contexto
// ---------------------------------------------------------------------------------------------

/** Medições de uma janela no contrato BrandMetrics (null se vierem fora do formato). */
export function parseMetrics(view, viewport) {
  if (!view?.metrics || typeof view.metrics !== 'object') return null;
  const parsed = BrandMetrics.safeParse({
    ...view.metrics,
    viewport,
    transferredBytes: Math.max(0, Math.round(Number(view.transferredBytes) || 0)),
  });
  return parsed.success ? parsed.data : null;
}

/**
 * Frases das medições com refs M1… (computador primeiro). Favicon e o texto do H1 ficam de fora,
 * como no Prospector (o modelo os citava como identidade da marca); "nenhum H1" continua.
 */
export function metricRefs(metrics, { pageText = true } = {}) {
  const out = [];
  for (const viewport of ['desktop', 'mobile']) {
    const m = metrics[viewport];
    if (!m) continue;
    for (const line of metricLines(m, { pageText })) {
      if (line.name === 'favicon') continue;
      // Sem cópia guardada (noarchive), nem o título da página fica.
      if (line.name === 'title' && !pageText) continue;
      if (line.name === 'h1' && m.h1Count > 0) continue;
      // O título é o mesmo da página nas duas janelas: só uma vez.
      if (line.name === 'title' && viewport === 'mobile' && metrics.desktop) continue;
      if (out.length >= MAX_METRICS) break;
      out.push({ ref: `M${out.length + 1}`, viewport, name: line.name, text: line.text });
    }
  }
  return out;
}

/** Rubrica das ofertas ativas (sem as de demonstração) ou a padrão. */
export function currentRubric() {
  let snap = null;
  try {
    snap = snapshot();
  } catch {
    snap = null;
  }
  const offers = snap?.offers || [];
  const active = new Set(offers.filter((o) => o.status === 'active' && !o.isDemo).map((o) => o.id));
  return visualRubric(snap?.rubrics || [], active);
}

const CONTEXT_TOPICS = new Set(['produto', 'publico', 'comunicacao', 'marca', 'site']);

/** O que o dossiê diz do negócio (refs K1…): resumo, público, ofertas e evidências que não são hipótese. */
export function contextRefs(analysis) {
  const r = analysis?.result;
  if (!r) return [];
  const texts = [];
  const c = r.company || {};
  if (c.summary) texts.push(`O que faz: ${c.summary}`);
  if (c.audience) texts.push(`Público: ${c.audience}`);
  if (Array.isArray(c.offerings) && c.offerings.length)
    texts.push(`Produtos e serviços: ${c.offerings.slice(0, 8).join('; ')}`);
  for (const e of r.evidence || []) {
    if (texts.length >= MAX_CONTEXT) break;
    if (!CONTEXT_TOPICS.has(e.topic) || (e.shownKind || e.kind) === 'hypothesis') continue;
    texts.push(str(e.statement, 300));
  }
  return texts.slice(0, MAX_CONTEXT).map((text, i) => ({ ref: `K${i + 1}`, text: str(text, 320) }));
}

// ---------------------------------------------------------------------------------------------
// Conferência da resposta do Claude
// ---------------------------------------------------------------------------------------------

const round2 = (v) => Math.round(v * 100) / 100;

/** Inferência sobre a captura: menor confiança da base (o site, 0,85) × fator limitado, até 0,9. */
export function inferenceConfidence(factor) {
  const f = Math.min(FACTOR_MAX, Math.max(FACTOR_MIN, Number(factor) || FACTOR_MIN));
  return round2(Math.min(INFERENCE_MAX, SITE_RELIABILITY * f));
}

const fileName = (path) =>
  String(path || '')
    .split(/[\\/]/)
    .pop()
    .toLowerCase();

/**
 * Confere a saída: critério da rubrica (um por critério), afirmação proibida, imagens que existem
 * e que o Claude abriu, medições citadas que existem. Devolve achados, posicionamento e descartes.
 * @param {object} output saída do Claude (esquema marca/v1)
 * @param {{ rubric: Array, metrics: Array, context: Array, images: Array<{part, file}>, read: string[] }} ctx
 */
export function verifyAudit(output, { rubric, metrics, context, images, read }) {
  const discards = [];
  const parsed = VisualAuditOutput.safeParse(output || {});
  if (!parsed.success)
    return { findings: [], positioning: null, discards: ['Resposta fora do formato.'] };
  const byKey = new Map(rubric.map((c) => [c.key, c]));
  const opened = new Set((read || []).map(fileName));
  // Janelas que têm imagem nesta captura e que o Claude de fato abriu.
  const seenViews = new Set(
    images
      .filter((img) => opened.has(fileName(img.file)))
      .map((img) => (img.part === 'mobile' ? 'mobile' : 'desktop')),
  );
  const metricIds = new Set(metrics.map((m) => m.ref));
  const contextIds = new Set(context.map((k) => k.ref));
  const used = new Set();
  const findings = [];
  for (const f of parsed.data.criteria) {
    const key = f.criterion.trim().toLowerCase();
    const criterion = byKey.get(key);
    if (!criterion) {
      discards.push(`Critério fora da rubrica: "${str(f.criterion, 40)}".`);
      continue;
    }
    if (used.has(key)) {
      discards.push(`Critério repetido: ${criterion.label}.`);
      continue;
    }
    if (!f.observation) {
      discards.push(`${criterion.label}: sem observação.`);
      continue;
    }
    const hit = forbiddenAssertion(f.observation);
    if (hit) {
      discards.push(`${criterion.label}: ${hit.reason}`);
      continue;
    }
    const cited = f.images.filter((v) => seenViews.has(v));
    const notSeen = f.images.filter((v) => !seenViews.has(v));
    if (notSeen.length)
      discards.push(
        `${criterion.label}: citou a captura do ${notSeen.map((v) => (v === 'mobile' ? 'celular' : 'computador')).join(' e ')}, que não foi aberta (a citação saiu).`,
      );
    const refs = f.metrics.filter((r) => metricIds.has(r));
    const unknown = f.metrics.filter((r) => !metricIds.has(r));
    if (unknown.length)
      discards.push(`${criterion.label}: medição inexistente citada (${unknown.join(', ')}).`);
    // Sem captura citada, vale o que o Claude abriu (como no Prospector: a base são as imagens
    // mostradas). Se citou só a que não abriu (o celular que falhou, por exemplo), a observação é
    // sobre ela: não herda a outra vista e precisa de medição própria para ficar.
    const views = f.images.length ? cited : [...seenViews];
    if (!views.length && !refs.length) {
      discards.push(`${criterion.label}: sem captura aberta nem medição que sustente o achado.`);
      continue;
    }
    used.add(key);
    findings.push({
      id: `V${findings.length + 1}`,
      criterion: criterion.key,
      label: criterion.label,
      score: f.score,
      nature: f.nature,
      observation: f.observation,
      images: views,
      metrics: refs,
      factor: f.factor,
      confidence: inferenceConfidence(f.factor),
      kind: 'inference',
    });
  }
  let positioning = null;
  const p = parsed.data.positioning;
  if (p) {
    const hit = forbiddenAssertion(`${p.statement} ${p.reasoning}`);
    const basedOn = p.basedOn.filter((r) => metricIds.has(r) || contextIds.has(r));
    const unknown = p.basedOn.filter((r) => !metricIds.has(r) && !contextIds.has(r));
    if (unknown.length)
      discards.push(`Posicionamento: referência inexistente (${unknown.join(', ')}).`);
    if (hit) discards.push(`Posicionamento: ${hit.reason}`);
    else if (!seenViews.size && !basedOn.some((r) => metricIds.has(r)))
      discards.push('Posicionamento sem captura aberta nem medição que o sustente.');
    else if (!p.statement) discards.push('Posicionamento sem frase.');
    else
      positioning = {
        statement: p.statement,
        reasoning: p.reasoning,
        basedOn,
        factor: p.factor,
        confidence: inferenceConfidence(p.factor),
        kind: 'inference',
      };
  }
  return { findings, positioning, discards };
}

// ---------------------------------------------------------------------------------------------
// Execução
// ---------------------------------------------------------------------------------------------

function setPhase(phase, detail = '') {
  activeBrand.phase = phase;
  activeBrand.detail = detail;
  changed();
}

function waitForEngine() {
  if (canRun()) return Promise.resolve(true);
  setPhase('waiting', engine.run?.label || '');
  return new Promise((resolve) => {
    const offs = [];
    const done = (value) => {
      clearTimeout(limit);
      offs.forEach((off) => off());
      resolve(value);
    };
    const limit = setTimeout(() => done(false), ENGINE_WAIT_MS);
    const check = () => {
      if (activeBrand.canceled) done(false);
      else if (canRun()) done(true);
    };
    // "brand" avisa o cancelamento; "engine", o fim da outra tarefa.
    offs.push(bus.on('engine', check), bus.on('brand', check));
  });
}

async function removeFolder(path) {
  if (!path) return;
  try {
    await engine.desktop.fs.rm(path, { recursive: true, force: true });
  } catch {
    // pasta já removida ou presa por outro programa: fica para a próxima captura
  }
}

/**
 * Pasta das capturas de uma empresa (ou de uma captura): montada sempre a partir da pasta de
 * trabalho e dos ids, nunca do caminho gravado no banco. null se algum id não servir.
 */
export function captureFolder(companyId, brandId = null) {
  const workdir = String(engine.workdir || '').replace(/[\\/]+$/, '');
  if (!workdir || !SAFE_ID.test(String(companyId || ''))) return null;
  if (brandId !== null && !SAFE_ID.test(String(brandId || ''))) return null;
  const base = `${workdir}\\capturas\\${companyId}`;
  return brandId === null ? base : `${base}\\${brandId}`;
}

/** Apaga do computador as pastas de captura da empresa, menos as de `keep` (ids). */
async function sweepCaptures(companyId, keep = new Set()) {
  const base = captureFolder(companyId);
  if (!base || !engine.desktop?.fs?.readdir) return;
  let entries = [];
  try {
    entries = await engine.desktop.fs.readdir(base);
  } catch {
    return; // sem pasta ainda
  }
  for (const entry of entries) {
    if (keep.has(entry.name)) continue;
    if (!entry.isDirectory && !entry.isFile) continue;
    await removeFolder(`${base}\\${entry.name}`);
  }
}

/**
 * Só a captura mais nova de cada empresa guarda imagens: as anteriores saem do computador.
 * Sem `keepId` (o site deixou de permitir), saem todas.
 */
async function dropOlderImages(companyId, keepId, note) {
  try {
    const snap = await store.db
      .collection(`empresas/${companyId}/marcas`)
      .orderBy('createdAt', 'desc')
      .limit(50)
      .get();
    for (const d of snap.docs) {
      const b = d.data();
      if (d.id === keepId || !b.imagesKept) continue;
      await removeFolder(captureFolder(companyId, d.id));
      await withRetry(() =>
        store.db.doc(`empresas/${companyId}/marcas/${d.id}`).update({
          imagesKept: false,
          imagesNote: note || 'Imagens substituídas pela captura mais nova.',
        }),
      );
    }
  } catch {
    // limpeza é melhor esforço
  }
  await sweepCaptures(companyId, new Set(keepId ? [keepId] : []));
}

/** Ids das capturas da empresa que ainda guardam imagens (para a varredura antes da próxima). */
async function keptBrandIds(companyId) {
  try {
    const snap = await store.db
      .collection(`empresas/${companyId}/marcas`)
      .orderBy('createdAt', 'desc')
      .limit(50)
      .get();
    return new Set(snap.docs.filter((d) => d.data().imagesKept).map((d) => d.id));
  } catch {
    return null;
  }
}

/**
 * Apaga as auditorias visuais da empresa e as imagens no computador (usado ao apagar a empresa).
 * Devolve quantos registros saíram.
 */
export async function deleteCompanyBrands(companyId) {
  let removed = 0;
  if (engine.desktop?.fs) await removeFolder(captureFolder(companyId));
  for (;;) {
    const snap = await store.db.collection(`empresas/${companyId}/marcas`).limit(200).get();
    if (!snap.docs.length) break;
    for (const d of snap.docs) {
      await withRetry(() => store.db.doc(`empresas/${companyId}/marcas/${d.id}`).delete());
      removed += 1;
    }
    if (snap.docs.length < 200) break;
  }
  return removed;
}

/** Resumo de uma janela capturada, sem o texto da página (fica só em memória). */
function viewSummary(view) {
  if (!view || view.failure) return { failure: view?.failure || 'unavailable' };
  return {
    status: Number(view.status) || 0,
    finalUrl: str(view.finalUrl, 500),
    pageHeight: Number(view.pageHeight) || 0,
    transferredBytes: Math.round(Number(view.transferredBytes) || 0),
    requests: Number(view.requests) || 0,
    blocked: {
      private: Number(view.blockedPrivate) || 0,
      restricted: Number(view.blockedRestricted) || 0,
      other: Number(view.blockedOther) || 0,
    },
    parts: (view.parts || []).slice(0, 3).map((p) => ({
      part: str(p.part, 20),
      file: str(p.file, 120),
      width: Number(p.width) || 0,
      height: Number(p.height) || 0,
      bytes: Number(p.bytes) || 0,
      sha256: str(p.sha256, 64),
    })),
  };
}

function helperFailure(error) {
  if (error?.message === 'prazo') return 'helper_timeout';
  return 'helper';
}

/**
 * Captura e audita a marca da empresa. Grava o registro "running" e devolve o id; o resto corre
 * em segundo plano e termina gravando o resultado (ou o motivo de não ter capturado).
 */
export async function startBrandAudit(company) {
  if (!platform && engine.desktop?.os?.platform)
    platform = await engine.desktop.os.platform().catch(() => '');
  const blocked = brandBlocked(company);
  if (blocked) throw new Error(blocked);
  const brandId = newId();
  const path = `empresas/${company.id}/marcas/${brandId}`;
  const folder = captureFolder(company.id, brandId);
  if (!folder || !folderRule(folder))
    throw new Error(
      'A pasta de trabalho do Claude Code não pode ser protegida para a leitura das capturas. Confira em Configurações › Motor.',
    );
  await withRetry(() =>
    store.db.doc(path).set({
      companyId: company.id,
      companyName: company.name,
      url: company.website,
      status: 'running',
      createdAt: nowIso(),
      promptVersion: PROMPT_VERSION,
      model: store.config.model || 'padrão da conta',
      folder,
      imagesKept: false,
      isDemo: Boolean(company.isDemo),
    }),
  );
  Object.assign(activeBrand, {
    companyId: company.id,
    brandId,
    phase: 'robots',
    startedAt: Date.now(),
    detail: '',
    canceled: false,
    proc: null,
    handle: null,
  });
  changed();
  record('marca.iniciada', { target: company.name, targetId: company.id });
  run(company, brandId, path, folder).catch(() => {});
  return brandId;
}

export function cancelBrand() {
  if (!activeBrand.companyId) return;
  activeBrand.canceled = true;
  activeBrand.proc?.kill?.().catch?.(() => {});
  activeBrand.handle?.cancel();
  changed();
}

/** Recusas em que o site deixou de permitir a leitura ou o uso por IA: as imagens antigas saem. */
const REVOKED = new Set([
  'robots_disallowed',
  'access_denied',
  'tdm_reserved',
  'redirect_disallowed',
]);

async function run(company, brandId, path, folder) {
  const started = Date.now();
  let doc = { status: 'error', failure: 'helper' };
  let keepImages = false;
  // Sobras de capturas anteriores (app fechado no meio, registro apagado) saem antes desta.
  const kept = await keptBrandIds(company.id);
  if (kept) await sweepCaptures(company.id, kept);
  try {
    doc = await capture(company, folder);
    keepImages = doc.status === 'done' && !doc.noArchive;
  } catch (error) {
    doc = activeBrand.canceled
      ? { status: 'canceled', error: 'Captura cancelada por você.' }
      : { status: 'error', failure: helperFailure(error) };
  }
  if (activeBrand.canceled && doc.status !== 'done')
    doc = { ...doc, status: 'canceled', error: 'Captura cancelada por você.', failure: '' };
  if (!keepImages) await removeFolder(folder);
  const failure = doc.failure || '';
  const final = {
    ...doc,
    failure,
    error:
      doc.error ||
      (failure
        ? `${FAILURE_MESSAGES[failure] || FAILURE_MESSAGES.helper}${doc.httpStatus ? ` (código ${doc.httpStatus})` : ''}`
        : ''),
    imagesKept: keepImages,
    finishedAt: nowIso(),
    durationMs: Date.now() - started,
  };
  try {
    await withRetry(() => store.db.doc(path).update(final));
    if (final.status === 'done') {
      await withRetry(() =>
        store.db.doc(`empresas/${company.id}`).update({ lastBrandAt: final.finishedAt }),
      );
      await dropOlderImages(company.id, keepImages ? brandId : null);
    } else if (final.status === 'blocked' && REVOKED.has(failure)) {
      await dropOlderImages(
        company.id,
        null,
        'Imagens apagadas: numa captura seguinte o site deixou de permitir a leitura ou o uso por IA.',
      );
    }
  } catch (e) {
    bus.emit('notice', `A auditoria da marca terminou, mas não foi salva: ${dbMessage(e)}`);
  }
  const action =
    final.status === 'done'
      ? 'marca.concluida'
      : final.status === 'canceled'
        ? 'marca.cancelada'
        : final.status === 'blocked'
          ? 'marca.bloqueada'
          : 'marca.falhou';
  record(action, {
    actor: final.status === 'done' ? 'claude' : 'sistema',
    target: company.name,
    targetId: company.id,
    summary:
      final.status === 'done'
        ? `${final.findings.length} critério(s) avaliados${final.noArchive ? '; imagens apagadas a pedido do site' : ''}.`
        : final.error,
  });
  Object.assign(activeBrand, {
    companyId: null,
    brandId: null,
    phase: '',
    detail: '',
    proc: null,
    handle: null,
  });
  changed();
}

const CLEANUP_TIMEOUT_MS = 30_000;
/** Recusas pelo site (não são erro do app). */
const BLOCKING = new Set(['access_denied', 'tdm_reserved', 'bot_challenge']);

function randomHex(bytes) {
  return [...crypto.getRandomValues(new Uint8Array(bytes))]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function originOf(address) {
  try {
    const u = new URL(address);
    return /^https?:$/.test(u.protocol) ? u.origin : '';
  } catch {
    return '';
  }
}

/** Endereços por onde a página da janela passou: a cadeia de redirecionamentos e o final. */
export function viewAddresses(view, requested) {
  const chain = Array.isArray(view?.chain) ? view.chain.slice(0, 10) : [];
  const all = [...chain, view?.finalUrl || requested]
    .map((a) => String(a || '').slice(0, 2048))
    .filter((a) => /^https?:\/\//i.test(a));
  return [...new Set(all.length ? all : [requested])];
}

const normalPath = (p) =>
  String(p || '')
    .replace(/\//g, '\\')
    .replace(/\\+$/, '')
    .toLowerCase();

/** O caminho está dentro da pasta (sem "..")? Barra e maiúsculas não importam (Windows). */
export function insideFolder(path, folder) {
  const p = normalPath(path);
  const f = normalPath(folder);
  return Boolean(f) && p.startsWith(`${f}\\`) && !p.slice(f.length).includes('..');
}

/** Medições sem o texto da página (título, H1, chamadas), para o banco quando o site pede noarchive. */
function withoutPageText(m) {
  return m ? { ...m, title: null, h1Text: null, ctaTexts: [], pageTextOmitted: true } : null;
}

/** Apaga as imagens de uma janela recusada (nomes conferidos). */
async function removeShots(folder, view) {
  for (const part of view?.parts || []) {
    if (!SHOT_FILE.test(String(part?.file || ''))) continue;
    try {
      await engine.desktop.fs.rm(`${folder}\\${part.file}`, { force: true });
    } catch {
      // já não estava lá
    }
  }
}

async function capture(company, folder) {
  const url = company.website;
  const restricted = [...RESTRICTED_WEB_HOSTS];
  // 1. robots.txt da página pedida.
  setPhase('robots');
  const robots = await runHelper({ action: 'robots', url, restricted }, ROBOTS_TIMEOUT_MS);
  const robotsResult = robotsDecision(robots, url);
  if (robotsResult === 'disallowed') return { status: 'blocked', failure: 'robots_disallowed' };
  if (robotsResult === 'unreachable') return { status: 'blocked', failure: 'robots_unreachable' };
  if (activeBrand.canceled) throw new Error('cancelado');

  // 2. Captura no computador e no celular. O perfil do navegador tem nome dado aqui: se a captura
  // for interrompida (cancelada ou fora do prazo), a limpeza fecha só aquele navegador.
  setPhase('capture');
  await engine.desktop.fs.mkdir(folder, { recursive: true });
  const profile = `prospector-marca-${randomHex(16)}`;
  let shot;
  try {
    shot = await runHelper(
      {
        action: 'capture',
        url,
        outDir: folder,
        prefix: 'captura',
        quality: 70,
        desktopMaxHeight: CAPTURE_MAX_HEIGHT.desktop,
        mobileMaxHeight: CAPTURE_MAX_HEIGHT.mobile,
        footerMaxHeight: FOOTER_MAX_HEIGHT,
        metricsScript: METRICS_SCRIPT,
        restricted,
        profile,
      },
      CAPTURE_TIMEOUT_MS,
    );
  } catch (error) {
    await runHelper({ action: 'cleanup', profile }, CLEANUP_TIMEOUT_MS, { track: false }).catch(
      () => {},
    );
    throw error;
  }
  if (activeBrand.canceled) throw new Error('cancelado');
  if (!shot?.ok) return { status: 'error', failure: 'helper' };
  if (shot.failure) {
    const blockedKinds = ['blocked_private', 'blocked_restricted'];
    return {
      status: blockedKinds.includes(shot.failure) ? 'blocked' : 'error',
      failure: FAILURE_MESSAGES[shot.failure] ? shot.failure : 'unavailable',
    };
  }
  const views = shot.views || {};
  const decision = pageDecision(views.desktop);
  if (decision.failure)
    return {
      status: BLOCKING.has(decision.failure) ? 'blocked' : 'error',
      failure: decision.failure,
      httpStatus: decision.status || null,
    };
  // robots.txt de cada endereço por onde a página passou (redirecionamentos e o endereço final),
  // no computador e no celular: o do site pedido já foi lido; o de outro site é lido agora.
  const robotsByOrigin = new Map([[originOf(url), robots]]);
  const viewAllowed = async (view) => {
    for (const address of viewAddresses(view, url)) {
      const origin = originOf(address);
      if (!origin) return false;
      if (!robotsByOrigin.has(origin))
        robotsByOrigin.set(
          origin,
          await runHelper({ action: 'robots', url: address, restricted }, ROBOTS_TIMEOUT_MS),
        );
      if (activeBrand.canceled) throw new Error('cancelado');
      if (robotsDecision(robotsByOrigin.get(origin), address) !== 'allowed') return false;
    }
    return true;
  };
  if (!(await viewAllowed(views.desktop)))
    return { status: 'blocked', failure: 'redirect_disallowed' };
  const finalUrl = str(views.desktop.finalUrl, 500) || url;
  let mobileDecision = views.mobile ? pageDecision(views.mobile) : { failure: 'unavailable' };
  // noai, noimageai ou reserva de TDM em qualquer das janelas recusam a captura inteira.
  if (mobileDecision.failure === 'access_denied' || mobileDecision.failure === 'tdm_reserved')
    return { status: 'blocked', failure: mobileDecision.failure };
  if (!mobileDecision.failure && !(await viewAllowed(views.mobile)))
    mobileDecision = { failure: 'redirect_disallowed' };
  // A janela do celular que não vale sai da pasta: o Claude Code lê a pasta inteira.
  if (mobileDecision.failure) await removeShots(folder, views.mobile);
  const noArchive = decision.noArchive || Boolean(mobileDecision.noArchive);
  const fullMetrics = {
    desktop: parseMetrics(views.desktop, 'desktop'),
    mobile: mobileDecision.failure ? null : parseMetrics(views.mobile, 'mobile'),
  };
  if (!fullMetrics.desktop && !fullMetrics.mobile) return { status: 'error', failure: 'metrics' };
  // Sem cópia guardada (noarchive): o banco fica sem o texto da página (título, H1, chamadas).
  const metrics = noArchive
    ? { desktop: withoutPageText(fullMetrics.desktop), mobile: withoutPageText(fullMetrics.mobile) }
    : fullMetrics;
  const captures = {
    desktop: viewSummary(views.desktop),
    mobile: mobileDecision.failure
      ? { failure: mobileDecision.failure }
      : viewSummary(views.mobile),
  };
  const images = [...captures.desktop.parts, ...(captures.mobile.parts || [])].map((p) => ({
    ...p,
    path: `${folder}\\${p.file}`,
  }));
  const refs = metricRefs(fullMetrics, { pageText: !noArchive });
  const rubric = currentRubric();
  let analysis = null;
  try {
    analysis = await latestDoneAnalysis(company.id);
  } catch {
    analysis = null;
  }
  const context = contextRefs(analysis);
  const base = {
    finalUrl,
    noArchive,
    captures,
    metrics,
    metricRefs: refs,
    rubric,
    context,
    analysisId: analysis?.id || null,
  };

  // 3. Auditoria pelo Claude Code (só leitura das imagens desta captura).
  if (!(await waitForEngine())) {
    if (activeBrand.canceled) throw new Error('cancelado');
    return { ...base, status: 'error', failure: 'engine_busy' };
  }
  setPhase('audit');
  const handle = runClaude({
    task: 'marca',
    label: `auditando a marca de ${company.name}`,
    promptFile: PROMPT_FILE,
    systemPrompt: SYSTEM_PROMPT,
    userPrompt: buildUserPrompt({ company, images, rubric, metrics: refs, context }),
    schema: SCHEMA,
    tools: ['Read'],
    readDir: folder,
    cwd: folder,
    timeoutMs: AUDIT_TIMEOUT_MS,
    context: { companyId: company.id, brandId: activeBrand.brandId, kind: 'marca' },
  });
  activeBrand.handle = handle;
  changed();
  const outcome = await handle.promise;
  activeBrand.handle = null;
  setPhase('saving');
  const audit = {
    model: outcome.model,
    usage: outcome.usage,
    trail: { files: (outcome.trail?.files || []).slice(0, 20) },
  };
  if (outcome.status !== 'done')
    return {
      ...base,
      ...audit,
      status: outcome.status === 'canceled' ? 'canceled' : 'error',
      error: outcome.error,
      errorDetail: str(outcome.errorDetail, 1500),
    };
  // Imagem lida = Read que deu certo, com o caminho completo dentro da pasta desta captura.
  const read = (outcome.trail?.files || [])
    .filter((f) => f.tool === 'Read' && f.ok === true && insideFolder(f.what, folder))
    .map((f) => f.what);
  const verified = verifyAudit(outcome.output, { rubric, metrics: refs, context, images, read });
  if (!verified.findings.length && !verified.positioning)
    return {
      ...base,
      ...audit,
      status: 'error',
      failure: 'no_findings',
      discards: verified.discards,
    };
  return {
    ...base,
    ...audit,
    status: 'done',
    findings: verified.findings,
    positioning: verified.positioning,
    discards: verified.discards.slice(0, 20),
    imagesRead: [...new Set(read.map(fileName))].slice(0, 6),
  };
}

/** Lê uma imagem da captura (base64) para mostrar na tela; null se não estiver mais no computador. */
export async function captureImage(brand, file) {
  const folder = captureFolder(brand?.companyId, brand?.id);
  if (!brand?.imagesKept || !folder || !engine.desktop?.fs) return null;
  if (!SHOT_FILE.test(String(file || ''))) return null;
  try {
    const data = await engine.desktop.fs.readFile(`${folder}\\${file}`, 'base64');
    return typeof data === 'string' && data ? `data:image/jpeg;base64,${data}` : null;
  } catch {
    return null;
  }
}

/** Abre a pasta das capturas no Explorador. */
export function showCaptureFolder(brand) {
  const folder = captureFolder(brand?.companyId, brand?.id);
  if (!brand?.imagesKept || !folder) return;
  engine.desktop?.shell?.showItemInFolder?.(folder)?.catch?.(() => {});
}

/** Validade das conclusões da auditoria visual (180 dias, política do Prospector). */
export function brandValidUntil(brand) {
  const at = Date.parse(brand?.finishedAt || brand?.createdAt) || Date.now();
  return new Date(at + BRAND_VALID_DAYS * 86_400_000).toISOString();
}
