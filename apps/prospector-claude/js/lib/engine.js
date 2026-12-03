// O motor: o Claude Code deste computador em modo automático (`claude -p`), ADR-0022.
// Única porta de saída para modelo do app: toda tarefa de IA passa por `runClaude`.
// O processo recebe só as ferramentas pedidas (pesquisa e leitura de páginas, ou nenhuma),
// em `dontAsk`, sem MCP, sem ganchos e sem histórico; o pedido entra pela entrada padrão.
import {
  extractUrls,
  formatDuration,
  friendly,
  parseJsonLoose,
  str,
  stripAnsi,
  urlKey,
} from './dom.js';
import { BLOCKED_HOSTS } from './catalog.js';
import { bus, store } from './store.js';

export const RUN_LIMIT_MS = 20 * 60 * 1000;
const SAFE_PATH = /^[^"%&|<>^]+\.exe$/i;
/** Texto guardado por página lida e das buscas, só em memória, para conferir trechos citados. */
const TEXT_PER_PAGE = 40000;
const SEARCH_TEXT_MAX = 300000;
/** Texto com que o WebFetch devolve uma página que não abriu (sem marcar como erro). */
const PAGE_FAILED =
  /^\s*(error|erro)\b|request failed|failed to fetch|status code [45]\d\d|returned HTTP [45]\d\d/i;

const DISALLOWED_FETCH = [];
for (const host of BLOCKED_HOSTS)
  DISALLOWED_FETCH.push(`WebFetch(domain:${host})`, `WebFetch(domain:www.${host})`);
DISALLOWED_FETCH.push('WebFetch(domain:br.linkedin.com)', 'WebFetch(domain:m.facebook.com)');
/** Ferramentas de leitura de arquivo: só valem com uma pasta (regra de caminho absoluto). */
const FILE_TOOLS = ['Read', 'Grep', 'Glob'];

/**
 * Regra de permissão do Claude Code para uma pasta: `//c/Users/.../pasta/**`. Só a forma absoluta
 * prende a leitura na pasta (testado no 2.1.283: a regra sem caminho deixou ler fora dela, e a
 * relativa recusou tudo). Caminho curto do Windows (8.3, com `~1`) não serve: devolve null.
 */
export function folderRule(dir) {
  const m = /^([a-z]):[\\/]+(.*)$/i.exec(String(dir || '').trim());
  // Parênteses e vírgula fechariam a regra ou abririam outra em --allowedTools: recusados.
  if (!m || /~\d/.test(dir) || /[*?"<>|(),]/.test(m[2])) return null;
  const rest = m[2].replace(/[\\/]+/g, '/').replace(/\/+$/, '');
  return `//${m[1].toLowerCase()}/${rest}/**`;
}

/** Lê uma string ainda aberta de um JSON parcial (`{"answer": "Olá, tud`), para mostrar ao vivo. */
export function partialString(json, key) {
  const m = new RegExp(`"${key}"\\s*:\\s*"`).exec(json);
  if (!m) return '';
  let out = '';
  for (let i = m.index + m[0].length; i < json.length; i += 1) {
    const c = json[i];
    if (c === '"') break;
    if (c !== '\\') {
      out += c;
      continue;
    }
    const n = json[i + 1];
    if (n === undefined) break;
    if (n === 'u') {
      const hex = json.slice(i + 2, i + 6);
      if (hex.length < 4) break;
      out += String.fromCharCode(parseInt(hex, 16) || 32);
      i += 5;
      continue;
    }
    out += { n: '\n', t: '\t', r: '', b: '', f: '' }[n] ?? n;
    i += 1;
  }
  return out;
}

export const engine = {
  desktop: null,
  status: 'checking', // checking | ready | logged-out | api-key | missing | cmd-only | bad-path | needs-permission | not-desktop | error
  permission: '',
  install: 'unavailable',
  path: '',
  home: '',
  workdir: '',
  version: '',
  message: '',
  loginLog: '',
  loginProc: null,
  run: null,
};

const changed = () => bus.emit('engine');

export async function initEngine(desktop) {
  engine.desktop = desktop;
  if (desktop?.fs) {
    await checkPermission();
  } else {
    engine.status = 'not-desktop';
    engine.install =
      (await desktop?.install?.state?.().catch(() => 'unavailable')) || 'unavailable';
    changed();
  }
}

export async function checkPermission() {
  const state = await engine.desktop.permissions.state('full-access').catch(() => 'unavailable');
  if (state === 'granted') return detectEngine();
  engine.status = 'needs-permission';
  engine.permission = state;
  changed();
}

export async function requestPermission() {
  try {
    await engine.desktop.permissions.request(['full-access']);
  } catch {
    // a resposta vem pelo estado abaixo
  }
  return checkPermission();
}

export function managePermissions() {
  return engine.desktop.permissions.manage().then(checkPermission, () => {});
}

export async function installOrOpen() {
  const install = engine.desktop?.install;
  if (!install) return;
  try {
    const state =
      engine.install === 'installed' && install.open
        ? await install.open()
        : await install.request();
    if (state === 'installed' || state === 'opened') engine.install = 'installed';
  } catch {
    // sem clique válido ou recusado: o botão continua
  }
  changed();
}

async function defaultWorkdir(home) {
  try {
    if (await engine.desktop.fs.exists('D:\\Prospector-dados'))
      return 'D:\\Prospector-dados\\claude';
  } catch {
    // sem D:, usa a pasta do usuário
  }
  return `${home.replace(/[\\/]+$/, '')}\\Prospector-Claude`;
}

export async function detectEngine() {
  const desktop = engine.desktop;
  if (!desktop?.fs) return;
  engine.status = 'checking';
  changed();
  try {
    const home = await desktop.os.homedir();
    engine.home = home;
    let path = str(store.config.claudePath, 400);
    if (path && !SAFE_PATH.test(path)) {
      engine.status = 'bad-path';
      return;
    }
    if (!path) {
      const guess = `${home.replace(/[\\/]+$/, '')}\\.local\\bin\\claude.exe`;
      if (await desktop.fs.exists(guess)) path = guess;
      else {
        const found = await desktop.childProcess.exec('where claude', { timeout: 15000 });
        const lines = found.stdout
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean);
        path = lines.find((l) => /\.exe$/i.test(l) && SAFE_PATH.test(l)) || '';
        if (!path && lines.length) {
          engine.status = 'cmd-only';
          return;
        }
      }
    }
    if (!path || !(await desktop.fs.exists(path))) {
      engine.status = 'missing';
      return;
    }
    const version = await desktop.childProcess.exec(`"${path}" --version`, { timeout: 30000 });
    const status = await desktop.childProcess.exec(`"${path}" auth status`, { timeout: 30000 });
    let auth = null;
    try {
      auth = JSON.parse(status.stdout);
    } catch {
      // saída inesperada: tratada como sem login
    }
    engine.path = path;
    engine.workdir = str(store.config.workdir, 400) || (await defaultWorkdir(home));
    engine.version = (version.stdout.trim().split(/\s+/)[0] || '').slice(0, 24);
    if (auth?.loggedIn && /api[_ -]?key/i.test(String(auth.authMethod || '')))
      engine.status = 'api-key';
    else engine.status = auth?.loggedIn ? 'ready' : 'logged-out';
  } catch (error) {
    engine.status = 'error';
    engine.message = friendly(error);
  } finally {
    changed();
  }
}

export function startLogin() {
  if (!engine.path || engine.loginProc) return;
  engine.loginLog = 'Abrindo o login no navegador. Conclua por lá e volte para cá.\n';
  changed();
  const proc = engine.desktop.childProcess.spawn(engine.path, ['auth', 'login'], {
    cwd: engine.home,
  });
  engine.loginProc = proc;
  const add = (chunk) => {
    engine.loginLog = (engine.loginLog + stripAnsi(chunk)).slice(-3000);
    changed();
  };
  proc.stdout.on('data', add);
  proc.stderr.on('data', add);
  proc.on('error', (error) => {
    add(`\n${friendly(error)}`);
    engine.loginProc = null;
  });
  proc.on('exit', () => {
    engine.loginProc = null;
    detectEngine();
  });
}

export const canRun = () => engine.status === 'ready' && !engine.run;

/**
 * Registro de consumo de cada tarefa (consumo/{id}), como o `llm_calls` do Prospector: tarefa,
 * resultado, tempo, buscas e o valor equivalente que o Claude Code informa (pago pela
 * assinatura). Só o tipo da tarefa e números; nunca o pedido, o rótulo nem a resposta. Falha ao gravar
 * não atrapalha a tarefa.
 */
function logUsage(run, outcome) {
  if (!store.db) return;
  const u = outcome.usage || {};
  const num = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);
  const doc = {
    task: run.task,
    status: outcome.status,
    at: new Date().toISOString(),
    durationMs: num(u.durationMs),
    costUsd: num(u.costUsd),
    turns: num(u.turns),
    searches: num(u.searches) ?? 0,
    pagesOpened: num(u.pagesOpened) ?? 0,
    inputTokens: num(u.inputTokens),
    outputTokens: num(u.outputTokens),
    model: str(outcome.model, 80),
  };
  const id = crypto.randomUUID();
  const write = () => store.db.doc(`consumo/${id}`).set(doc);
  write().catch((error) => {
    if (error?.code !== 'unavailable') return;
    setTimeout(() => write().catch(() => {}), 1500);
  });
}

// ---------------------------------------------------------------------------------------------
// Execução
// ---------------------------------------------------------------------------------------------
function contentText(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content))
    return content.map((c) => (typeof c === 'string' ? c : c?.text || '')).join('\n');
  return '';
}

/**
 * O Windows aceita até 32 767 caracteres na linha de comando, e o esquema JSON vai nela (aspas
 * viram \"). Folga para o caminho do executável e variações.
 */
export const MAX_COMMAND_LINE = 31000;

export function commandLineLength(args, exe = engine.path || '') {
  return args.reduce(
    (total, arg) => total + 3 + String(arg).length + (String(arg).match(/"/g) || []).length,
    String(exe).length,
  );
}

function buildArgs({ promptPath, schema, tools, partial, readDir, blockedHosts }) {
  const args = ['-p', '--output-format', 'stream-json', '--verbose'];
  if (partial) args.push('--include-partial-messages');
  if (schema) args.push('--json-schema', JSON.stringify(schema));
  args.push('--system-prompt-file', promptPath, '--tools', tools.join(','));
  // Leitura de arquivo só dentro da pasta pedida: a permissão vai com o caminho absoluto.
  const rule = readDir ? folderRule(readDir) : null;
  const allowed = tools.flatMap((t) =>
    FILE_TOOLS.includes(t) ? (rule ? [`${t}(${rule})`] : []) : [t],
  );
  if (allowed.length) args.push('--allowedTools', allowed.join(','));
  if (tools.includes('WebFetch')) {
    const extra = blockedHosts.flatMap((host) => [
      `WebFetch(domain:${host})`,
      `WebFetch(domain:www.${host})`,
    ]);
    args.push('--disallowedTools', ...DISALLOWED_FETCH, ...extra);
  }
  args.push(
    '--permission-mode',
    'dontAsk',
    '--strict-mcp-config',
    '--no-session-persistence',
    '--setting-sources',
    'project',
    '--disable-slash-commands',
  );
  if (store.config.model) args.push('--model', store.config.model);
  if (store.config.effort) args.push('--effort', store.config.effort);
  return args;
}

function explainFailure(run) {
  const text = `${run.stderr} ${run.result?.result || ''} ${run.lastText}`.toLowerCase();
  const detail = [
    `subtype=${run.result?.subtype || '-'}`,
    `code=${run.code}`,
    `stderr=${run.stderr.slice(-1000)}`,
    `result=${String(run.result?.result || '').slice(0, 300)}`,
  ].join(' | ');
  if (run.timedOut) return { error: 'A tarefa passou do tempo limite e foi interrompida.', detail };
  if (run.overBudget)
    return {
      error: 'A tarefa passou do limite de buscas e páginas e foi interrompida. Tente de novo.',
      detail,
    };
  if (/not logged in|please run \/login|oauth|authenticat|invalid api key|401/.test(text)) {
    return {
      error: 'O Claude Code não está conectado à sua conta. Use "Entrar na conta" no topo.',
      detail,
    };
  }
  if (/usage limit|rate limit|limit reached|429|overloaded|529/.test(text)) {
    return {
      error:
        'O limite de uso da sua assinatura foi atingido ou o serviço está sobrecarregado. Tente mais tarde.',
      detail,
    };
  }
  return {
    error:
      'O Claude Code terminou sem entregar o resultado. Tente de novo; se repetir, confira o login e a internet.',
    detail,
  };
}

/**
 * Roda uma tarefa no Claude Code. Uma por vez no app inteiro.
 * @returns {{ promise: Promise<object>, cancel: () => void, run: object }}
 */
export function runClaude({
  task,
  label,
  promptFile,
  systemPrompt,
  userPrompt,
  schema = null,
  tools = ['WebSearch', 'WebFetch'],
  timeoutMs = RUN_LIMIT_MS,
  context = {},
  partial = false,
  onDelta = null,
  readDir = null,
  cwd = null,
  blockedHosts = [],
  budget = null,
}) {
  if (!canRun()) throw new Error('O motor não está pronto ou já há uma tarefa em andamento.');
  if (tools.some((t) => FILE_TOOLS.includes(t)) && !folderRule(readDir))
    throw new Error(
      'A pasta de dados do Copiloto não pôde ser protegida; a leitura de arquivos ficou desligada.',
    );
  const planned = buildArgs({
    promptPath: `${engine.workdir}\\${promptFile}`,
    schema,
    tools,
    partial,
    readDir,
    blockedHosts,
  });
  if (commandLineLength(planned) > MAX_COMMAND_LINE)
    throw new Error(
      'O pedido ficou grande demais para a linha de comando do Claude Code. Avise o suporte do app.',
    );
  const run = {
    task,
    label,
    context,
    startedAt: Date.now(),
    log: [],
    buffer: '',
    stderr: '',
    lastText: '',
    searches: [],
    pages: [],
    files: [],
    fileTools: {},
    toolUrls: {},
    blocks: {},
    live: '',
    answerJson: '',
    opened: new Set(),
    failed: new Set(),
    seen: new Set(),
    texts: new Map(),
    searchText: '',
    result: null,
    structured: null,
    text: '',
    model: '',
    finished: false,
    canceled: false,
    timedOut: false,
    overBudget: false,
    blockedApiKey: false,
    proc: null,
    code: null,
  };
  engine.run = run;
  changed();

  const log = (kind, text) => {
    run.log.push({
      kind,
      text: String(text || '').slice(0, 400),
      time: formatDuration(Date.now() - run.startedAt) || '0 s',
    });
    if (run.log.length > 200) run.log.shift();
    bus.emit('run');
  };

  // Orçamento de pesquisa da tarefa (o prompt pede; aqui se garante): passou do dobro, para.
  const checkBudget = () => {
    if (!budget || run.overBudget) return;
    const over =
      (budget.searches && run.searches.length > budget.searches * 2) ||
      (budget.pages && run.pages.length > budget.pages * 2);
    if (!over) return;
    run.overBudget = true;
    log('fail', 'Passou do limite de buscas e páginas desta tarefa. Interrompendo.');
    run.proc?.kill().catch(() => {});
  };

  const handle = (event) => {
    if (!event || typeof event !== 'object') return;
    if (event.type === 'system' && event.subtype === 'init') {
      run.model = event.model || run.model;
      if (event.apiKeySource && event.apiKeySource !== 'none') {
        run.blockedApiKey = true;
        log('fail', 'O Claude Code abriu com chave de API (cobrança por uso). Interrompendo.');
        run.proc?.kill().catch(() => {});
        return;
      }
      log('info', `Claude Code começou${run.model ? ` (${run.model})` : ''}.`);
      return;
    }
    if (event.type === 'stream_event') {
      const e = event.event || {};
      if (e.type === 'content_block_start') {
        run.blocks[e.index] = e.content_block?.type === 'tool_use' ? e.content_block.name : '';
      } else if (e.type === 'content_block_delta' && onDelta) {
        const d = e.delta || {};
        if (d.type === 'text_delta' && d.text) {
          run.live += d.text;
          onDelta('text', run.live);
        } else if (d.type === 'input_json_delta' && run.blocks[e.index] === 'StructuredOutput') {
          run.answerJson += d.partial_json || '';
          onDelta('answer', partialString(run.answerJson, 'answer'));
        }
      } else if (e.type === 'message_start') {
        run.live = '';
        run.answerJson = '';
      }
      return;
    }
    if (event.type === 'assistant') {
      for (const block of event.message?.content || []) {
        if (block.type === 'tool_use') {
          const input = block.input || {};
          if (FILE_TOOLS.includes(block.name)) {
            const what = str(input.file_path || input.pattern || input.path, 300);
            // "ok" só depois do resultado: leitura recusada ou arquivo inexistente não conta como lida.
            const entry = { tool: block.name, what, ok: null };
            run.files.push(entry);
            if (block.id) run.fileTools[block.id] = entry;
            log('file', `${block.name} ${what}`);
          } else if (block.name === 'WebSearch') {
            run.searches.push(str(input.query, 200));
            log('search', input.query);
            checkBudget();
          } else if (block.name === 'WebFetch') {
            run.toolUrls[block.id] = String(input.url || '');
            run.pages.push({ url: str(input.url, 500), ok: null });
            log('fetch', input.url);
            checkBudget();
          } else if (block.name === 'StructuredOutput') {
            run.structured = input;
            log('info', 'Montando o resultado.');
          } else {
            log('info', `Ferramenta ${block.name}`);
          }
        } else if (block.type === 'text' && block.text?.trim()) {
          run.lastText = block.text.trim();
          run.text += `${block.text}\n`;
          log('text', block.text.trim().slice(0, 280));
        }
      }
      return;
    }
    if (event.type === 'user') {
      const results = (event.message?.content || []).filter((b) => b.type === 'tool_result');
      // Código HTTP que o Claude Code informa para a página (vem junto quando há um só resultado).
      const httpCode = results.length === 1 ? Number(event.tool_use_result?.code) || 0 : 0;
      for (const block of results) {
        const file = run.fileTools[block.tool_use_id];
        if (file) {
          file.ok = !block.is_error && !/^\s*<tool_use_error>/.test(contentText(block.content));
          continue;
        }
        const url = run.toolUrls[block.tool_use_id];
        const text = contentText(block.content);
        // Página recusada (403, 404…) volta como resultado comum, com o erro no texto: não conta
        // como lida nem serve para conferir trechos.
        const ok =
          !!url && !block.is_error && httpCode < 400 && !PAGE_FAILED.test(text.slice(0, 300));
        // O que o Claude Code recebeu de cada página e das buscas, para conferir trechos depois.
        if (ok) run.texts.set(urlKey(url), { url, text: text.slice(0, TEXT_PER_PAGE) });
        else if (!url && run.searchText.length < SEARCH_TEXT_MAX)
          run.searchText += `\n${text.slice(0, SEARCH_TEXT_MAX - run.searchText.length)}`;
        if (url) {
          const page = run.pages.find((p) => p.url === url.slice(0, 500) && p.ok === null);
          if (page) page.ok = ok;
          (ok ? run.opened : run.failed).add(urlKey(url));
          log(ok ? 'ok' : 'fail', url);
        } else {
          for (const u of extractUrls(text)) run.seen.add(urlKey(u));
        }
      }
      if (event.tool_use_result) {
        for (const u of extractUrls(JSON.stringify(event.tool_use_result))) run.seen.add(urlKey(u));
      }
      return;
    }
    if (event.type === 'result') {
      run.result = event;
      if (Array.isArray(event.permission_denials) && event.permission_denials.length) {
        log(
          'info',
          `${event.permission_denials.length} acesso(s) recusado(s) pelas regras do app.`,
        );
      }
    }
  };

  const feed = (chunk) => {
    run.buffer += chunk;
    let newline;
    while ((newline = run.buffer.indexOf('\n')) >= 0) {
      const line = run.buffer.slice(0, newline).trim();
      run.buffer = run.buffer.slice(newline + 1);
      if (!line) continue;
      try {
        handle(JSON.parse(line));
      } catch {
        // linha que não é JSON: ignorada
      }
    }
  };

  let resolve;
  const promise = new Promise((r) => (resolve = r));

  const finish = () => {
    if (run.finished) return;
    run.finished = true;
    clearTimeout(run.timer);
    clearInterval(run.tick);
    if (run.buffer.trim()) {
      try {
        handle(JSON.parse(run.buffer.trim()));
      } catch {
        // resto incompleto
      }
    }
    const r = run.result;
    let output = r?.structured_output ?? run.structured ?? null;
    if (!output && schema && typeof r?.result === 'string') output = parseJsonLoose(r.result);
    let status = 'done';
    let error = '';
    let errorDetail = '';
    if (run.canceled) {
      status = 'canceled';
      error = 'Tarefa cancelada por você.';
    } else if (run.blockedApiKey) {
      status = 'error';
      error =
        'O Claude Code estava usando chave de API (cobrança por uso) e a tarefa foi interrompida. O app só roda pela assinatura.';
    } else if (!r || r.is_error || (schema && !output)) {
      status = 'error';
      ({ error, detail: errorDetail } = explainFailure(run));
    }
    const outcome = {
      status,
      error,
      errorDetail: errorDetail.slice(0, 1500),
      output: status === 'done' ? output : null,
      text: status === 'done' ? String(r?.result || run.text || '').trim() : '',
      model: run.model || store.config.model || 'padrão da conta',
      usage: {
        durationMs: r?.duration_ms ?? Date.now() - run.startedAt,
        turns: r?.num_turns ?? null,
        costUsd: typeof r?.total_cost_usd === 'number' ? r.total_cost_usd : null,
        // O Claude Code informa 0 em server_tool_use mesmo com buscas: vale o que passou no andamento.
        searches: Math.max(
          run.searches.length,
          r?.usage?.server_tool_use?.web_search_requests || 0,
        ),
        pagesOpened: run.pages.filter((p) => p.ok).length,
        pagesFailed: run.pages.filter((p) => p.ok === false).length,
        inputTokens: r?.usage?.input_tokens ?? null,
        outputTokens: r?.usage?.output_tokens ?? null,
      },
      trail: {
        searches: run.searches.slice(0, 40),
        pages: run.pages.slice(0, 40),
        files: run.files.slice(0, 40),
      },
      sources: {
        opened: run.opened,
        failed: run.failed,
        seen: run.seen,
        texts: run.texts,
        searchText: run.searchText,
      },
    };
    engine.run = null;
    changed();
    logUsage(run, outcome);
    resolve(outcome);
  };

  const cancel = () => {
    if (run.finished) return;
    run.canceled = true;
    log('info', 'Cancelando…');
    if (run.proc) run.proc.kill().catch(() => {});
    else finish();
  };
  run.cancel = cancel;

  (async () => {
    try {
      await engine.desktop.fs.mkdir(engine.workdir, { recursive: true });
      const promptPath = `${engine.workdir}\\${promptFile}`;
      await engine.desktop.fs.writeFile(promptPath, systemPrompt, 'utf8');
      log('info', 'Abrindo o Claude Code.');
      const proc = engine.desktop.childProcess.spawn(
        engine.path,
        buildArgs({ promptPath, schema, tools, partial, readDir, blockedHosts }),
        { cwd: cwd || engine.workdir },
      );
      run.proc = proc;
      proc.stdout.on('data', (chunk) => {
        if (!run.finished) feed(chunk);
      });
      proc.stderr.on('data', (chunk) => {
        run.stderr = (run.stderr + stripAnsi(chunk)).slice(-4000);
      });
      proc.on('error', (error) => {
        run.stderr += `\n${String(error?.message || error)}`;
        finish();
      });
      proc.on('close', (code) => {
        run.code = code;
        finish();
      });
      proc.on('exit', (code) => {
        run.code = code;
        setTimeout(finish, 1500);
      });
      run.timer = setTimeout(() => {
        run.timedOut = true;
        proc.kill().catch(() => {});
      }, timeoutMs);
      run.tick = setInterval(() => bus.emit('run'), 1000);
      await proc.stdin.write(userPrompt);
      await proc.stdin.end();
    } catch (error) {
      run.stderr += `\n${String(error?.message || error)}`;
      finish();
    }
  })();

  return { promise, cancel, run };
}
