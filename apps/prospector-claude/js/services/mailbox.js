// Caixa de envio (A7; fatia E3 do Prospector, ADR-0016): a caixa do usuário (SMTP e IMAP), a senha
// guardada só neste computador pelo DPAPI do Windows, a conferência (login, SPF, DKIM e DMARC) e o
// e-mail de teste só para a própria caixa. Nenhuma empresa recebe nada daqui: o envio para empresas
// (E4) e a leitura de respostas (E5) continuam fora, como no Prospector (KI-171 e KI-172).
// Quem fala com os servidores é o auxiliar em PowerShell (lib/caixa-ps1.js), rodado pelo app
// instalado. No navegador dá para ver e editar a caixa, mas não gravar a senha, testar nem enviar.
// Banco: config/caixa (a caixa, a última conferência e os carimbos de teste). A senha nunca vai
// para o banco, o histórico ou a tela.
import { CAIXA_PS1 } from '../lib/caixa-ps1.js';
import { record } from '../lib/audit.js';
import { list, newId, nowIso, oneOf, str } from '../lib/dom.js';
import { engine } from '../lib/engine.js';
import { FormError, parseWith } from '../lib/forms.js';
import { bus, store, watch, withRetry } from '../lib/store.js';
import { footerPolicy, senderIdentity } from './relationship.js';
import {
  MAILBOX_CHECK_LABELS,
  MAILBOX_STATUS_LABELS,
  MailboxPasswordInput,
  MailboxSettingsInput,
  assessDkim,
  assessDmarc,
  assessSpf,
  authenticatedAddress,
  dkimSelectorsFor,
  emailDomain,
  emailIdentityFrom,
  isPublicHostname,
  mailboxCheckIssues,
  mailboxCheckPasses,
  providerForHost,
  renderEmail,
  withContactFooter,
} from '../vendor/dominio.js';

export { MAILBOX_CHECK_LABELS, MAILBOX_STATUS_LABELS };

/** Ponto de partida da caixa: a da Hostinger (decisão do usuário no Prospector, 2026-11-25). */
export const HOSTINGER_PRESET = {
  smtpHost: 'smtp.hostinger.com',
  smtpPort: 465,
  imapHost: 'imap.hostinger.com',
  imapPort: 993,
  dailyLimit: 20,
};

const DOC = 'config/caixa';
const TEST_INTERVAL_MS = 60_000;
/** Cliques seguidos em "Testar conexão" com a senha errada podem bloquear a conta no provedor. */
const CHECK_INTERVAL_MS = 10_000;
const HELPER_TIMEOUT_MS = 3 * 60_000;
const POWERSHELL = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe';
const TEST_SUBJECT = 'Teste do Prospector: modelo de e-mail';
const FIELDS = [
  'address',
  'displayName',
  'smtpHost',
  'smtpPort',
  'imapHost',
  'imapPort',
  'username',
  'dailyLimit',
];
const CONNECTION_FIELDS = ['address', 'smtpHost', 'smtpPort', 'imapHost', 'imapPort', 'username'];
const OUTCOMES = ['ok', 'auth_failed', 'unreachable', 'tls_failed', 'not_tested'];

/** Estado da caixa nesta janela. `secret.state`: unknown | unavailable | none | set | error. */
export const mail = {
  ready: false,
  error: '',
  mailbox: null,
  platform: '',
  secret: { state: 'unknown', setAt: null, dropped: false },
  busy: '',
  lastTestLocal: 0,
};

const changed = () => bus.emit('mailbox');
export const onMailbox = (fn) => bus.on('mailbox', fn);

// ---------------------------------------------------------------------------------------------
// Leitura
// ---------------------------------------------------------------------------------------------

let stopWatch = null;
let watchers = 0;

/** Assina a caixa enquanto alguma tela precisa dela. Devolve a função de cancelar. */
export function watchMailbox() {
  watchers += 1;
  startWatch();
  return () => {
    watchers -= 1;
    if (watchers <= 0 && stopWatch) {
      stopWatch();
      stopWatch = null;
      watchers = 0;
      mail.ready = false;
    }
  };
}

// A tela pode abrir antes do banco (a rota monta primeiro): a assinatura começa quando ele chega.
bus.on('companies', () => startWatch());

function startWatch() {
  if (!stopWatch && store.db && watchers > 0) {
    stopWatch = watch(
      store.db.collection('config').limit(20),
      (docs) => {
        const doc = docs.find((d) => d.id === 'caixa');
        mail.mailbox = doc ? { ...doc } : null;
        mail.ready = true;
        mail.error = '';
        changed();
        refreshSecret();
      },
      (state, message) => {
        if (state !== 'error') return;
        mail.error = message;
        mail.ready = true;
        changed();
      },
    );
  }
}

/** A senha vale para estes servidores e este usuário; trocar qualquer um deles a desliga. */
export const bindOf = (m) =>
  [m.smtpHost, m.imapHost, m.username]
    .map((x) =>
      String(x || '')
        .trim()
        .toLowerCase(),
    )
    .join('|');

/** O que uma conferência testou; muda quando a caixa muda de servidor, porta, usuário ou senha. */
function connectionParts(m) {
  return [m.address, `${m.smtpHost}:${m.smtpPort}`, `${m.imapHost}:${m.imapPort}`, m.username];
}
export function connectionKey(m, secret = mail.secret) {
  return [...connectionParts(m), secret.state === 'set' ? secret.setAt : 'sem-senha'].join('|');
}

/**
 * A última conferência, se for da caixa como ela está agora. Fora do app instalado não dá para
 * saber da senha deste computador: vale a conferência da mesma conexão, marcada como de lá.
 */
export function currentCheck(m = mail.mailbox) {
  const check = m?.lastCheck;
  if (!check?.details?.connection) return null;
  if (mail.secret.state === 'unavailable' || mail.secret.state === 'unknown') {
    const prefix = `${connectionParts(m).join('|')}|`;
    return check.details.connection.startsWith(prefix) ? { ...check, elsewhere: true } : null;
  }
  return check.details.connection === connectionKey(m) ? check : null;
}

export function issuesFor(m, check) {
  return mailboxCheckIssues(check, {
    domain: emailDomain(m.address),
    smtpHost: m.smtpHost,
    imapHost: m.imapHost,
    provider: providerForHost(m.smtpHost),
    dkimSelectors: dkimSelectorsFor(m.smtpHost),
  });
}

/** Situação mostrada: conferida só com uma conferência atual e sem bloqueio. */
export function statusOf(m = mail.mailbox) {
  if (!m) return null;
  if (m.status === 'paused') return 'paused';
  const check = currentCheck(m);
  return check && mailboxCheckPasses(issuesFor(m, check)) ? 'verified' : 'unverified';
}

export const testRecipient = (m = mail.mailbox) => (m ? authenticatedAddress(m) : null);

// ---------------------------------------------------------------------------------------------
// O auxiliar (PowerShell) e a senha deste computador
// ---------------------------------------------------------------------------------------------

/** Aberto no navegador (claude.ai), sem o acesso ao computador do app instalado. */
const inBrowser = () => engine.status === 'not-desktop' || !engine.desktop?.fs;

/** Por que gravar senha, testar e enviar não funcionam aqui (null = funcionam). */
export function helperBlocked() {
  if (inBrowser())
    return 'Gravar a senha, testar a conexão e enviar o teste só funcionam no app instalado no computador. Aqui no navegador dá para ver e editar a caixa.';
  if (engine.status === 'checking') return 'Conferindo o acesso a este computador…';
  if (engine.status === 'needs-permission')
    return 'O app precisa do acesso a este computador (o mesmo do motor). Permita em Configurações › Motor.';
  if (mail.platform && mail.platform !== 'win32')
    return 'A caixa de envio usa a proteção de senha do Windows e só funciona no Windows.';
  return null;
}

async function caixaDir() {
  const home = engine.home || (await engine.desktop.os.homedir());
  return `${home.replace(/[\\/]+$/, '')}\\AppData\\Local\\Prospector-Claude\\caixa`;
}

async function refreshSecret() {
  if (!mail.platform && engine.desktop?.os?.platform)
    mail.platform = await engine.desktop.os.platform().catch(() => '');
  if (helperBlocked()) {
    mail.secret = { state: 'unavailable', setAt: null, dropped: false };
    changed();
    return;
  }
  const fs = engine.desktop.fs;
  try {
    const path = `${await caixaDir()}\\senha.dpapi`;
    if (!(await fs.exists(path))) {
      mail.secret = { state: 'none', setAt: null, dropped: mail.secret.dropped };
    } else {
      let meta = null;
      try {
        meta = JSON.parse(await fs.readFile(path, 'utf8'));
      } catch {
        // arquivo ilegível: tratado como senha de outra caixa
      }
      if (!mail.mailbox || meta?.bind !== bindOf(mail.mailbox)) {
        // Senha de outros servidores ou de outro usuário: não vale para esta caixa e sai daqui.
        await fs.rm(path, { force: true });
        mail.secret = { state: 'none', setAt: null, dropped: true };
      } else {
        mail.secret = {
          state: 'set',
          setAt: typeof meta.setAt === 'string' ? meta.setAt.slice(0, 40) : null,
          dropped: false,
        };
      }
    }
  } catch {
    mail.secret = { state: 'error', setAt: null, dropped: false };
  }
  changed();
}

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

/**
 * Roda o auxiliar com um pedido. O pedido (com a senha, quando há) vai pela entrada padrão, nunca
 * na linha de comando; a resposta volta em base64. O que o processo escreve em stderr é ignorado.
 */
async function runHelper(request) {
  const d = engine.desktop;
  const dir = await caixaDir();
  await d.fs.mkdir(dir, { recursive: true });
  const script = `${dir}\\caixa.ps1`;
  // Com BOM: o Windows PowerShell 5.1 lê script sem BOM na página de código antiga.
  await d.fs.writeFile(script, `\uFEFF${CAIXA_PS1}`, 'utf8');
  const exe = (await d.fs.exists(POWERSHELL).catch(() => false)) ? POWERSHELL : 'powershell.exe';
  return new Promise((resolve, reject) => {
    let out = '';
    let done = false;
    const proc = d.childProcess.spawn(
      exe,
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script],
      { cwd: dir },
    );
    const finish = (fn) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      fn();
    };
    const settle = () =>
      finish(() => {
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
      HELPER_TIMEOUT_MS,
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

function helperError(error) {
  if (error?.message === 'prazo')
    return 'O teste passou de 3 minutos e foi interrompido. Confira a internet deste computador e tente de novo.';
  if (/^EPERM/.test(String(error?.message)))
    return 'O app não tem permissão para rodar programas neste computador. Confira em Configurações › Motor.';
  return 'O auxiliar da caixa não respondeu como esperado. Tente de novo; se repetir, feche e abra o app.';
}

function requireMailbox() {
  if (!mail.mailbox) throw new FormError({}, ['Salve a caixa de envio primeiro.']);
  return mail.mailbox;
}

function requireHelper() {
  const blocked = helperBlocked();
  if (blocked) throw new FormError({}, [blocked]);
  if (mail.busy)
    throw new FormError({}, ['Espere terminar o que está em andamento na caixa de envio.']);
}

// ---------------------------------------------------------------------------------------------
// Ações
// ---------------------------------------------------------------------------------------------

/** Converte o formulário: portas e limite como números (o contrato recusa o resto). */
export function mailboxFromForm(fd) {
  const num = (v) => (String(v ?? '').trim() === '' ? Number.NaN : Number(v));
  return {
    address: String(fd.get('address') || '').trim(),
    displayName: String(fd.get('displayName') || '').trim(),
    smtpHost: String(fd.get('smtpHost') || '')
      .trim()
      .toLowerCase(),
    smtpPort: num(fd.get('smtpPort')),
    imapHost: String(fd.get('imapHost') || '')
      .trim()
      .toLowerCase(),
    imapPort: num(fd.get('imapPort')),
    username: String(fd.get('username') || '').trim(),
    dailyLimit: num(fd.get('dailyLimit')),
  };
}

export async function saveMailbox(raw) {
  if (!store.db) throw new FormError({}, ['Abra o app pelo claude.ai para salvar a caixa.']);
  const input = parseWith(MailboxSettingsInput, raw);
  const before = mail.mailbox;
  const now = nowIso();
  if (!before) {
    await withRetry(() =>
      store.db.doc(DOC).set({
        ...input,
        status: 'unverified',
        verifiedAt: null,
        lastCheck: null,
        lastCheckAt: null,
        lastTestAt: null,
        createdAt: now,
        updatedAt: now,
      }),
    );
    record('caixa.criada', { target: input.address, summary: 'Caixa de envio cadastrada.' });
    mail.mailbox = { ...input, status: 'unverified', createdAt: now, updatedAt: now };
    await refreshSecret();
    return inBrowser()
      ? 'Caixa salva. A senha e o teste de conexão ficam para o app instalado no computador.'
      : 'Caixa salva. Agora grave a senha e clique em Testar conexão.';
  }
  const fields = FIELDS.filter((k) => before[k] !== input[k]);
  if (!fields.length) return 'Nada mudou.';
  const connection = fields.some((k) => CONNECTION_FIELDS.includes(k));
  const passwordGone = bindOf(before) !== bindOf(input);
  await withRetry(() =>
    store.db.doc(DOC).update({
      ...input,
      updatedAt: now,
      ...(connection ? { status: 'unverified', verifiedAt: null } : {}),
    }),
  );
  // A auditoria leva os nomes dos campos, nunca os valores (KI-015 do Prospector).
  record('caixa.editada', { target: input.address, summary: `Campos: ${fields.join(', ')}.` });
  mail.mailbox = { ...before, ...input };
  if (passwordGone) await refreshSecret();
  if (passwordGone && mail.secret.dropped)
    return 'Caixa salva. Como o servidor ou o usuário mudou, a senha gravada neste computador foi apagada: grave a senha de novo.';
  if (!connection) return 'Caixa salva.';
  return inBrowser()
    ? 'Caixa salva. A conexão mudou: teste de novo no app instalado no computador.'
    : 'Caixa salva. Clique em Testar conexão de novo.';
}

export async function savePassword(raw) {
  const { password } = parseWith(MailboxPasswordInput, raw);
  const m = requireMailbox();
  requireHelper();
  mail.busy = 'password';
  changed();
  try {
    let out;
    try {
      out = await runHelper({ action: 'save-password', password, bind: bindOf(m) });
    } catch (error) {
      throw new FormError({}, [helperError(error)]);
    }
    if (!out?.ok) throw new FormError({}, ['Não foi possível gravar a senha neste computador.']);
    await refreshSecret();
    await withRetry(() =>
      store.db.doc(DOC).update({ status: 'unverified', verifiedAt: null, updatedAt: nowIso() }),
    );
    record('caixa.senha', {
      target: m.address,
      summary: 'Senha gravada neste computador, protegida pelo Windows.',
    });
    return 'Senha gravada neste computador. Agora clique em Testar conexão.';
  } finally {
    mail.busy = '';
    changed();
  }
}

export async function forgetPassword() {
  const m = requireMailbox();
  requireHelper();
  const path = `${await caixaDir()}\\senha.dpapi`;
  await engine.desktop.fs.rm(path, { force: true });
  await refreshSecret();
  record('caixa.senha-apagada', {
    target: m.address,
    summary: 'Senha da caixa apagada deste computador.',
  });
}

function txtResult(raw) {
  if (!raw || typeof raw !== 'object') return { status: 'error', records: [] };
  return {
    status: oneOf(raw.status, ['found', 'missing', 'error'], 'error'),
    records: list(raw.records, 20).map((r) => str(r, 2000)),
  };
}

const clip = (record) => (record == null ? null : String(record).slice(0, 512));

/** Testa o login (SMTP e IMAP) e o DNS do domínio. Uma por vez, com 10 s entre uma e outra. */
export async function checkMailbox() {
  const m = requireMailbox();
  requireHelper();
  const last = Date.parse(m.lastCheckAt || '') || 0;
  if (Date.now() - last < CHECK_INTERVAL_MS)
    throw new FormError({}, [
      'Espere alguns segundos entre um teste e outro: tentativas seguidas com a senha errada podem bloquear a conta no provedor.',
    ]);
  mail.busy = 'check';
  changed();
  try {
    // Reservado antes de conectar: dois cliques não testam duas vezes.
    await withRetry(() => store.db.doc(DOC).update({ lastCheckAt: nowIso() }));
    await refreshSecret();
    const key = connectionKey(m);
    const domain = emailDomain(m.address);
    const selectors = dkimSelectorsFor(m.smtpHost);
    const publicDomain = isPublicHostname(domain);
    const names = publicDomain
      ? [domain, `_dmarc.${domain}`, ...selectors.map((s) => `${s}._domainkey.${domain}`)]
      : [];
    let out;
    try {
      out = await runHelper({
        action: 'check',
        username: m.username,
        bind: bindOf(m),
        smtp: { host: m.smtpHost, port: m.smtpPort },
        imap: { host: m.imapHost, port: m.imapPort },
        dns: names,
      });
    } catch (error) {
      throw new FormError({}, [helperError(error)]);
    }
    if (!out?.ok) throw new FormError({}, [helperError(null)]);
    const failed = { status: 'error', records: [] };
    const txt = (name) => (publicDomain ? txtResult(out.dns?.[name]) : failed);
    const spf = assessSpf(txt(domain), providerForHost(m.smtpHost));
    const dmarc = assessDmarc(txt(`_dmarc.${domain}`));
    const dkim = assessDkim(
      selectors.map((selector) => ({ selector, result: txt(`${selector}._domainkey.${domain}`) })),
    );
    const check = {
      id: newId(),
      smtp: oneOf(out.smtp, OUTCOMES, 'unreachable'),
      imap: oneOf(out.imap, OUTCOMES, 'unreachable'),
      spf: spf.status,
      dkim: dkim.status,
      dmarc: dmarc.status,
      details: {
        domain,
        spfRecord: clip(spf.record),
        dmarcRecord: clip(dmarc.record),
        dkimSelectors: dkim.selectors.slice(0, 10),
        connection: key,
      },
      checkedAt: nowIso(),
    };
    const issues = issuesFor(m, check);
    const passed = mailboxCheckPasses(issues);
    // A caixa pode ter mudado (servidor, usuário ou senha) enquanto conferíamos: aí não vale.
    const snap = await store.db.doc(DOC).get();
    const latest = snap.exists ? snap.data() : null;
    if (!latest || connectionKey(latest) !== key) return { check, issues, passed, stale: true };
    await withRetry(() =>
      store.db.doc(DOC).update({
        lastCheck: check,
        status: latest.status === 'paused' ? 'paused' : passed ? 'verified' : 'unverified',
        verifiedAt: passed ? check.checkedAt : null,
        updatedAt: nowIso(),
      }),
    );
    const blocking = issues.filter((i) => i.severity === 'blocking').length;
    record(passed ? 'caixa.conferida' : 'caixa.nao-conferida', {
      actor: 'sistema',
      target: m.address,
      summary: passed
        ? `Login e DNS conferidos${issues.length ? ` (${issues.length} aviso${issues.length > 1 ? 's' : ''})` : ''}.`
        : `${blocking} ${blocking === 1 ? 'item precisa' : 'itens precisam'} de ajuste.`,
    });
    return { check, issues, passed, stale: false };
  } finally {
    mail.busy = '';
    changed();
  }
}

/** Por que o teste ainda não pode ser enviado (null = pode), na ordem do Prospector. */
export function testBlocked(m = mail.mailbox) {
  if (!senderIdentity()) return 'Salve quem assina primeiro.';
  if (!m) return 'Salve a caixa de envio primeiro.';
  const blocked = helperBlocked();
  if (blocked) return blocked;
  if (mail.secret.state !== 'set') return 'Grave a senha da caixa primeiro.';
  const check = currentCheck(m);
  if (!check) return 'Clique em Testar conexão primeiro.';
  if (check.smtp !== 'ok')
    return 'O login de envio falhou na última conferência. Corrija o que aparece acima e teste de novo.';
  return null;
}

function testBody(firstName) {
  return [
    'Oi! Este é um e-mail de teste do Prospector.',
    'Ele mostra como as suas mensagens vão chegar: cabeçalho, assinatura e rodapé, montados a partir de quem assina, cadastrado em Configurações › E-mail. Nenhuma empresa recebeu esta mensagem; ela foi enviada só para a sua própria caixa.',
    'Se algo estiver fora do lugar (imagem, link ou rede social), ajuste quem assina e envie outro teste.',
    `Abraço,\n${firstName}`,
  ].join('\n\n');
}

/** O e-mail de teste: o mesmo `renderEmail` do Prospector, com o rodapé da Conformidade. */
export function testEmail(identity = senderIdentity()) {
  if (!identity) return null;
  const policy = footerPolicy();
  const name = String(identity.content.senderName || '').trim();
  const firstName = name.split(/\s+/)[0] || name;
  return renderEmail({
    subject: TEST_SUBJECT,
    body: withContactFooter(testBody(firstName), policy, {
      firstContact: true,
      awaitingFirstReply: false,
    }),
    policy,
    identity: emailIdentityFrom(identity.content),
    headerTag: 'E-mail de teste · Prospector',
  });
}

// --- MIME (só ASCII: cabeçalhos em palavras codificadas, corpos em base64) -------------------

const utf8Length = (text) => new TextEncoder().encode(text).length;

function encodedWords(text) {
  if (/^[\x20-\x7e]*$/.test(text)) return null;
  const words = [];
  let chunk = '';
  for (const ch of text) {
    if (chunk && utf8Length(chunk + ch) > 45) {
      words.push(chunk);
      chunk = '';
    }
    chunk += ch;
  }
  if (chunk) words.push(chunk);
  return words.map((w) => `=?UTF-8?B?${toBase64(w)}?=`).join('\r\n ');
}

const oneLine = (text) =>
  String(text || '')
    .replace(/[\r\n\t]+/g, ' ')
    .trim();

function headerText(text) {
  const clean = oneLine(text);
  return encodedWords(clean) || clean;
}

function displayName(name) {
  const clean = oneLine(name);
  const encoded = encodedWords(clean);
  if (encoded) return encoded;
  return /[()<>[\]:;@\\,."]/.test(clean) ? `"${clean.replace(/["\\]/g, '\\$&')}"` : clean;
}

function mimeDate(d = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const months = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
    'Jul',
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec',
  ];
  const offset = -d.getTimezoneOffset();
  const abs = Math.abs(offset);
  return `${days[d.getDay()]}, ${pad(d.getDate())} ${months[d.getMonth()]} ${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())} ${offset >= 0 ? '+' : '-'}${pad(Math.floor(abs / 60))}${pad(abs % 60)}`;
}

const base64Lines = (text) => toBase64(text).match(/.{1,76}/g) || [''];

export function buildTestMime({ fromName, from, to, subject, html, text, messageId, date }) {
  const boundary = `prospector-${newId()}`;
  return [
    `From: ${displayName(fromName)} <${from}>`,
    `To: ${to}`,
    `Subject: ${headerText(subject)}`,
    `Date: ${mimeDate(date)}`,
    `Message-ID: ${messageId}`,
    'MIME-Version: 1.0',
    'X-Prospector: teste',
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    ...base64Lines(text),
    `--${boundary}`,
    'Content-Type: text/html; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    ...base64Lines(html),
    `--${boundary}--`,
  ].join('\r\n');
}

const SEND_ERRORS = {
  password_missing:
    'A senha não está gravada neste computador. Grave a senha e teste a conexão de novo.',
  auth_failed: 'O servidor de envio recusou o usuário ou a senha. Grave a senha de novo e teste.',
  tls_failed: 'A conexão segura com o servidor de envio falhou. Confira a porta e teste de novo.',
  unreachable:
    'Não foi possível conectar ao servidor de envio. Confira a internet deste computador e tente de novo.',
  rejected: 'O servidor de envio recusou a mensagem de teste. Tente de novo mais tarde.',
};

/** Envia o teste só para a caixa que o login prova, no máximo um por minuto. */
export async function sendTestToSelf() {
  const blocked = testBlocked();
  if (blocked) throw new FormError({}, [blocked]);
  const m = requireMailbox();
  requireHelper();
  const last = Math.max(mail.lastTestLocal, Date.parse(m.lastTestAt || '') || 0);
  if (Date.now() - last < TEST_INTERVAL_MS)
    throw new FormError({}, ['Espere um minuto entre um e-mail de teste e outro.']);
  mail.busy = 'test';
  mail.lastTestLocal = Date.now();
  changed();
  try {
    // Reservado antes de conectar: vale como tentativa, mesmo se falhar.
    await withRetry(() => store.db.doc(DOC).update({ lastTestAt: nowIso() }));
    const email = testEmail();
    const to = authenticatedAddress(m).toLowerCase();
    const messageId = `<${newId()}@${emailDomain(m.address)}>`;
    const message = buildTestMime({
      fromName: m.displayName,
      from: m.address.toLowerCase(),
      to,
      subject: email.subject,
      html: email.html,
      text: email.text,
      messageId,
    });
    let out;
    try {
      out = await runHelper({
        action: 'send-test',
        username: m.username,
        bind: bindOf(m),
        from: m.address,
        smtp: { host: m.smtpHost, port: m.smtpPort },
        message,
      });
    } catch (error) {
      throw new FormError({}, [helperError(error)]);
    }
    if (!out?.ok)
      throw new FormError({}, [
        SEND_ERRORS[out?.error] || SEND_ERRORS[out?.outcome] || helperError(null),
      ]);
    // O histórico leva só o Message-ID (como o email.test_sent do Prospector).
    record('caixa.teste-enviado', {
      target: m.address,
      summary: `Message-ID: ${messageId}`.slice(0, 300),
    });
    return { to: str(out.to, 254) || to, messageId };
  } finally {
    mail.busy = '';
    changed();
  }
}
