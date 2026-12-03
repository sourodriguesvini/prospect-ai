// Simulação local do runtime do artefato para a bancada de teste: banco em memória com a mesma
// interface (doc/collection, get/set/update/delete, onSnapshot, orderBy/limit/where) e um
// `desktop` cujo Claude Code repete uma saída gravada (uma por tarefa). Só para test/harness.html.

function matches(path, collection) {
  const parts = path.split('/');
  const base = collection.split('/');
  return parts.length === base.length + 1 && parts.slice(0, -1).join('/') === collection;
}

function createDb() {
  const data = new Map();
  const listeners = new Set();
  const notify = () => queueMicrotask(() => listeners.forEach((fn) => fn()));
  const clone = (v) => JSON.parse(JSON.stringify(v));
  const snapDoc = (path) => ({
    id: path.split('/').at(-1),
    exists: data.has(path),
    data: () => clone(data.get(path)),
  });

  function doc(path) {
    return {
      id: path.split('/').at(-1),
      async get() {
        return snapDoc(path);
      },
      async set(value) {
        if (new Blob([JSON.stringify(value)]).size > 262144)
          throw Object.assign(new Error('grande'), { code: 'invalid_argument' });
        data.set(path, clone(value));
        notify();
      },
      async update(value) {
        if (!data.has(path))
          throw Object.assign(new Error('não existe'), { code: 'invalid_argument' });
        data.set(path, { ...data.get(path), ...clone(value) });
        notify();
      },
      async delete() {
        data.delete(path);
        notify();
      },
      onSnapshot(next) {
        const fn = () => next(snapDoc(path));
        listeners.add(fn);
        fn();
        return () => listeners.delete(fn);
      },
    };
  }

  function collection(path, opts = {}) {
    const run = () => {
      let docs = [...data.keys()]
        .filter((k) => matches(k, path))
        .map((k) => ({ id: k.split('/').at(-1), value: data.get(k) }));
      for (const [field, op, val] of opts.where || [])
        docs = docs.filter((d) => (op === '==' ? d.value[field] === val : true));
      if (opts.orderBy) {
        const [field, dir] = opts.orderBy;
        docs.sort(
          (a, b) =>
            String(a.value[field] ?? '').localeCompare(String(b.value[field] ?? '')) *
            (dir === 'desc' ? -1 : 1),
        );
      }
      if (opts.limit) docs = docs.slice(0, opts.limit);
      return {
        docs: docs.map((d) => ({ id: d.id, data: () => clone(d.value) })),
        metadata: { fromCache: false },
      };
    };
    return {
      where: (f, op, v) =>
        collection(path, { ...opts, where: [...(opts.where || []), [f, op, v]] }),
      orderBy: (f, dir = 'asc') => collection(path, { ...opts, orderBy: [f, dir] }),
      // Mesmo teto do banco do artefato: 1 a 1000 documentos por consulta.
      limit: (n) => {
        if (!Number.isInteger(n) || n < 1 || n > 1000)
          throw Object.assign(new Error('limit fora de 1..1000'), { code: 'invalid_argument' });
        return collection(path, { ...opts, limit: n });
      },
      async get() {
        return run();
      },
      onSnapshot(next) {
        const fn = () => next(run());
        listeners.add(fn);
        setTimeout(fn, 30);
        return () => listeners.delete(fn);
      },
    };
  }

  return { doc, collection, _data: data };
}

/** Gravação pela tarefa: o nome do arquivo de prompt de sistema diz qual é (analise-v1.md, descoberta-v1.md). */
function fixtureFor(fixtures, args) {
  const promptFile = String(args[args.indexOf('--system-prompt-file') + 1] || '');
  const task = Object.keys(fixtures).find((name) => promptFile.includes(name));
  return fixtures[task] || fixtures.analise;
}

const BANCADA_DIR = 'C:/Users/teste/Prospector-Claude/capturas/(bancada)';

function createDesktop({ fixtures, speed }) {
  const files = new Map();
  globalThis.__mockFiles = files;
  const handlers = () => ({ data: [], exit: [], close: [], error: [] });
  return {
    fs: {
      async exists(p) {
        return /claude\.exe$/i.test(p) || files.has(p);
      },
      async rm(p, options = {}) {
        files.delete(p);
        if (options.recursive)
          for (const key of [...files.keys()]) if (key.startsWith(`${p}\\`)) files.delete(key);
      },
      async mkdir() {},
      async writeFile(p, content) {
        files.set(p, content);
      },
      async readFile(p) {
        return files.get(p) || '';
      },
      // Pastas existem só pelos arquivos dentro delas (mkdir não guarda nada).
      async readdir(p) {
        const prefix = `${p}\\`;
        const names = new Map();
        for (const key of files.keys()) {
          if (!key.startsWith(prefix)) continue;
          const [name, ...more] = key.slice(prefix.length).split('\\');
          names.set(name, names.get(name) || more.length > 0);
        }
        if (!names.size) throw new Error('ENOENT: no such file or directory');
        return [...names].map(([name, dir]) => ({
          name,
          isFile: !dir,
          isDirectory: dir,
          isSymbolicLink: false,
        }));
      },
    },
    os: { homedir: async () => 'C:\\Users\\teste', platform: async () => 'win32' },
    permissions: {
      state: async () => 'granted',
      request: async () => 'granted',
      manage: async () => {},
    },
    install: { state: async () => 'installed' },
    app: { dock: { setIcon: async () => {} } },
    childProcess: {
      async exec(cmd) {
        if (/--version/.test(cmd))
          return { stdout: '2.1.283 (Claude Code)\n', stderr: '', code: 0 };
        if (/auth status/.test(cmd))
          return {
            stdout: JSON.stringify({
              loggedIn: true,
              authMethod: 'claude.ai',
              subscriptionType: 'max',
            }),
            stderr: '',
            code: 0,
          };
        return { stdout: '', stderr: '', code: 0 };
      },
      spawn(command, args, options) {
        if (/powershell/i.test(command))
          return /marca\.ps1$/i.test(String(args[args.length - 1] || ''))
            ? marcaSpawn(files, command, args, options, handlers)
            : caixaSpawn(files, command, args, options, handlers);
        const out = handlers();
        const err = handlers();
        const own = handlers();
        let killed = false;
        const emit = (list, ...a) => list.forEach((fn) => fn(...a));
        const proc = {
          args,
          stdout: { on: (ev, fn) => out[ev]?.push(fn) },
          stderr: { on: (ev, fn) => err[ev]?.push(fn) },
          stdin: {
            // Guarda o pedido (o prompt do usuário vai pela entrada padrão) para a bancada conferir.
            write: async (data) => {
              (globalThis.__stdin ||= []).push(String(data));
            },
            end: async () => {
              const text = await fetch(fixtureFor(fixtures, args)).then((r) => r.text());
              const lines = text.split('\n').filter(Boolean);
              // A gravação da marca usa uma pasta fixa: vira a pasta real desta captura.
              const cwd = String(options?.cwd || '').replace(/\\/g, '/');
              for (const line of lines) {
                if (killed) break;
                await new Promise((r) => setTimeout(r, speed));
                emit(out.data, `${cwd ? line.split(BANCADA_DIR).join(cwd) : line}\n`);
              }
              emit(own.exit, killed ? null : 0);
              emit(own.close, killed ? null : 0);
            },
          },
          on: (ev, fn) => own[ev]?.push(fn),
          kill: async () => {
            killed = true;
          },
        };
        globalThis.__lastSpawn = { command, args, options };
        (globalThis.__spawns ||= []).push({ command, args, options });
        return proc;
      },
    },
  };
}

// Auxiliar da caixa (A7) simulado: responde pelo pedido e por globalThis.__caixa, sem rede.
// __caixa = { smtp, imap, send, dns: {nome: {status, records}}, delay, fail }. Guarda os pedidos
// (sem a senha) em __caixaPedidos para a bancada conferir.
function caixaSpawn(files, command, args, options, handlers) {
  const out = handlers();
  const own = handlers();
  let input = '';
  const emit = (list, ...a) => list.forEach((fn) => fn(...a));
  const script = String(args[args.length - 1] || '');
  const dir = script.slice(0, script.lastIndexOf('\\'));
  const conf = () => globalThis.__caixa || {};
  const b64 = (text) => btoa(String.fromCharCode(...new TextEncoder().encode(text)));
  const unb64 = (text) =>
    new TextDecoder().decode(Uint8Array.from(atob(text), (c) => c.charCodeAt(0)));
  const respond = (req) => {
    const c = conf();
    const secretPath = `${dir}\\senha.dpapi`;
    const secret = files.has(secretPath) ? JSON.parse(files.get(secretPath)) : null;
    const hasPass = Boolean(secret && secret.bind === req.bind);
    if (c.fail) return { ok: false, error: 'internal', kind: 'Teste' };
    if (req.action === 'save-password') {
      const setAt = new Date().toISOString();
      files.set(secretPath, JSON.stringify({ v: 1, bind: req.bind, setAt, blob: 'simulado' }));
      return { ok: true, setAt };
    }
    if (req.action === 'check') {
      const dns = {};
      for (const n of req.dns || [])
        dns[n] = (c.dns || {})[n] || { status: 'missing', records: [] };
      return {
        ok: true,
        smtp: hasPass ? c.smtp || 'ok' : 'not_tested',
        imap: hasPass ? c.imap || 'ok' : 'not_tested',
        dns,
      };
    }
    if (req.action === 'send-test') {
      if (!hasPass) return { ok: false, error: 'password_missing' };
      const login = String(req.username || '')
        .trim()
        .toLowerCase();
      const to = /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(login) ? login : req.from;
      const outcome = c.send || 'sent';
      return { ok: outcome === 'sent', outcome, to };
    }
    return { ok: false, error: 'bad_request' };
  };
  const proc = {
    args,
    stdout: { on: (ev, fn) => out[ev]?.push(fn) },
    stderr: { on: () => {} },
    stdin: {
      write: async (data) => {
        input += data;
      },
      end: async () => {
        const req = JSON.parse(unb64(input.trim()));
        const { password, message, ...rest } = req;
        (globalThis.__caixaPedidos ||= []).push({
          ...rest,
          hasPassword: Boolean(password),
          message: message ? message.slice(0, 6000) : undefined,
        });
        await new Promise((r) => setTimeout(r, conf().delay ?? 150));
        emit(out.data, b64(JSON.stringify(respond(req))));
        emit(own.exit, 0);
        emit(own.close, 0);
      },
    },
    on: (ev, fn) => own[ev]?.push(fn),
    kill: async () => {},
  };
  (globalThis.__spawns ||= []).push({ command, args, options });
  return proc;
}

// Auxiliar da marca (A8) simulado: robots e captura, sem rede nem navegador. Responde por
// globalThis.__marca = { robots (objeto ou função do endereço), failure, page: { status, mime,
// robotsHeader, tdmHeader, title, finalUrl, chain, metas, mobileFailure, mobileFinalUrl,
// mobileChain, mobileMetas, mobileTitle }, delay, crash }. As imagens são desenhadas aqui
// (sintéticas) e gravadas no sistema de arquivos simulado. Pedidos (sem o script de medição) em
// __marcaPedidos; a limpeza (action cleanup) também entra lá.
const SAMPLE_METRICS = {
  pageWidth: 1280,
  pageHeight: 5200,
  title: 'Página de teste da bancada',
  hasViewportMeta: true,
  horizontalOverflow: false,
  fonts: ['Inter', 'Georgia'],
  textColors: ['#222222', '#5A5A5A'],
  backgroundColors: ['#FFFFFF', '#F4F1EA'],
  accentColors: ['#C2410C'],
  h1Count: 1,
  h1Text: 'Título de teste',
  imageCount: 14,
  imagesWithoutAlt: 3,
  ctaTexts: ['Fale conosco', 'Ver produtos'],
  navLinkCount: 7,
  smallTapTargets: 6,
  lowContrastTexts: 2,
  contrastSamples: 20,
  smallTextPercent: 9,
  hasFavicon: true,
  hasOgImage: false,
  logo: { found: true, width: 180, height: 48, format: 'raster' },
  forms: 1,
  domContentLoadedMs: 640,
};

function drawShot(width, height, label) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const g = canvas.getContext('2d');
  g.fillStyle = '#F4F1EA';
  g.fillRect(0, 0, width, height);
  g.fillStyle = '#FFFFFF';
  g.fillRect(0, 0, width, 90);
  g.fillStyle = '#C2410C';
  g.fillRect(24, 28, 120, 34);
  g.fillStyle = '#222222';
  g.font = `bold ${Math.round(width / 22)}px sans-serif`;
  g.fillText('Captura sintética da bancada', 24, 180);
  g.font = `${Math.round(width / 40)}px sans-serif`;
  g.fillText(label, 24, 230);
  for (let y = 300; y < height - 40; y += 160) {
    g.fillStyle = y % 320 === 140 ? '#E7E2D6' : '#FFFFFF';
    g.fillRect(24, y, width - 48, 120);
  }
  return canvas.toDataURL('image/jpeg', 0.7).split(',')[1];
}

function marcaSpawn(files, command, args, options, handlers) {
  const out = handlers();
  const own = handlers();
  let input = '';
  const emit = (list, ...a) => list.forEach((fn) => fn(...a));
  const conf = () => globalThis.__marca || {};
  const b64 = (text) => btoa(String.fromCharCode(...new TextEncoder().encode(text)));
  const unb64 = (text) =>
    new TextDecoder().decode(Uint8Array.from(atob(text), (c) => c.charCodeAt(0)));
  const view = (req, viewport) => {
    const page = conf().page || {};
    const mobile = viewport === 'mobile';
    if (mobile && page.mobileFailure) return { failure: 'unavailable' };
    const width = mobile ? 390 : 1280;
    const parts = mobile
      ? [{ part: 'mobile', file: `${req.prefix}-mobile.jpg`, width, height: 1700 }]
      : [
          { part: 'desktop', file: `${req.prefix}-desktop.jpg`, width, height: 1600 },
          { part: 'desktop-footer', file: `${req.prefix}-desktop-rodape.jpg`, width, height: 900 },
        ];
    for (const part of parts) {
      const data = drawShot(part.width, part.height, `${part.part} · ${req.url}`);
      files.set(`${req.outDir}\\${part.file}`, data);
      Object.assign(part, { bytes: Math.round((data.length * 3) / 4), sha256: 'simulado' });
    }
    const finalUrl = (mobile ? page.mobileFinalUrl : null) ?? page.finalUrl ?? req.url;
    const title = (mobile ? page.mobileTitle : null) ?? page.title ?? SAMPLE_METRICS.title;
    return {
      status: page.status ?? 200,
      mime: page.mime ?? 'text/html',
      finalUrl,
      chain: (mobile ? page.mobileChain : null) ?? page.chain ?? [req.url],
      robotsHeader: page.robotsHeader ?? '',
      tdmHeader: page.tdmHeader ?? '',
      transferredBytes: mobile ? 820000 : 2400000,
      requests: mobile ? 60 : 95,
      blockedPrivate: 0,
      blockedRestricted: 4,
      blockedOther: 2,
      slow: false,
      pageHeight: mobile ? 6100 : 5200,
      facts: {
        title,
        text: page.text ?? 'Texto da página de teste da bancada.',
        href: req.url,
        metas: (mobile ? page.mobileMetas : null) ?? page.metas ?? [],
      },
      metrics: {
        ...SAMPLE_METRICS,
        title,
        pageWidth: width,
        horizontalOverflow: mobile,
        smallTapTargets: mobile ? 11 : 6,
      },
      parts,
    };
  };
  const respond = (req) => {
    const c = conf();
    if (req.action === 'robots') {
      const robots = typeof c.robots === 'function' ? c.robots(req.url) : c.robots;
      return { ok: true, ...(robots || { outcome: 'status', status: 404 }) };
    }
    if (req.action === 'cleanup')
      return /^prospector-marca-[0-9a-f]{32}$/.test(String(req.profile || ''))
        ? { ok: true, removed: true }
        : { ok: false, error: 'bad_request' };
    if (req.action === 'capture') {
      if (c.failure) return { ok: true, failure: c.failure };
      return {
        ok: true,
        browser: 'msedge',
        views: { desktop: view(req, 'desktop'), mobile: view(req, 'mobile') },
      };
    }
    return { ok: false, error: 'bad_request' };
  };
  let killed = false;
  const proc = {
    args,
    stdout: { on: (ev, fn) => out[ev]?.push(fn) },
    stderr: { on: () => {} },
    stdin: {
      write: async (data) => {
        input += data;
      },
      end: async () => {
        const req = JSON.parse(unb64(input.trim()));
        const { metricsScript, restricted, ...rest } = req;
        (globalThis.__marcaPedidos ||= []).push({
          ...rest,
          hasMetricsScript: Boolean(metricsScript),
          restricted: (restricted || []).length,
        });
        await new Promise((r) => setTimeout(r, conf().delay ?? 300));
        if (killed) return;
        // crash: o auxiliar morre com saída ilegível (PowerShell bloqueado, script corrompido).
        const crash = conf().crash;
        emit(out.data, crash ? 'Erro inesperado no PowerShell' : b64(JSON.stringify(respond(req))));
        emit(own.exit, crash ? 1 : 0);
        emit(own.close, crash ? 1 : 0);
      },
    },
    on: (ev, fn) => own[ev]?.push(fn),
    kill: async () => {
      killed = true;
      emit(own.exit, null);
      emit(own.close, null);
    },
  };
  (globalThis.__spawns ||= []).push({ command, args, options });
  return proc;
}

export function createMockClaude(options) {
  const db = createDb();
  const desktop = createDesktop(options);
  globalThis.__mockDb = db;
  return {
    use: async (name) =>
      name === 'db' ? db : name === 'desktop' && !options.browserOnly ? desktop : null,
  };
}
