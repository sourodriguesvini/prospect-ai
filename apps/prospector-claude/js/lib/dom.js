// Utilidades de tela e de texto. Tudo que vem de fora (banco, Claude, páginas) entra como texto,
// nunca como HTML: `h()` usa textContent e `link()` só aceita https.

export const $ = (selector, root = document) => root.querySelector(selector);

export function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value == null || value === false) continue;
    if (key === 'class') el.className = value;
    else if (key === 'text') el.textContent = value;
    else if (key.startsWith('on') && typeof value === 'function')
      el.addEventListener(key.slice(2), value);
    else el.setAttribute(key, value === true ? '' : String(value));
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid == null || kid === false || kid === '') continue;
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

export function link(url, label) {
  const text = label || url || '';
  if (typeof url === 'string' && /^https:\/\//i.test(url)) {
    return h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, text);
  }
  return h('span', {}, text);
}

/** Ícones de traço (desenhados aqui, 24×24). */
const ICONS = {
  today:
    'M12 3v2M12 19v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M3 12h2M19 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4M12 8a4 4 0 1 0 0 8a4 4 0 1 0 0-8',
  compass: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18M15.5 8.5l-2 5-5 2 2-5z',
  building:
    'M4 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16M16 9h3a1 1 0 0 1 1 1v11M3 21h18M8 7h4M8 11h4M8 15h4',
  chat: 'M21 15a2 2 0 0 1-2 2H8l-5 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z',
  sparkle:
    'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z',
  chart: 'M4 20V10M10 20V4M16 20v-7M21 20H3',
  check: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18M8 12.5l2.5 2.5L16 9.5',
  settings: 'M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0M14 4v4M8 10v4M16 16v4',
  target:
    'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18M12 7a5 5 0 1 0 0 10a5 5 0 1 0 0-10M12 11a1 1 0 1 0 0 2a1 1 0 1 0 0-2',
  shield: 'M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6zM8.5 12l2.5 2.5 4.5-4.5',
  mail: 'M3 6a1 1 0 0 1 1-1h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1zM3 7l9 6 9-6',
  scroll:
    'M8 3h10a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-3h4M8 3v13M8 3a2 2 0 0 0-2 2v1M11 8h6M11 12h6',
  eye: 'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12zM12 9a3 3 0 1 0 0 6a3 3 0 1 0 0-6',
  menu: 'M4 6h16M4 12h16M4 18h16',
  close: 'M6 6l12 12M18 6L6 18',
  plus: 'M12 5v14M5 12h14',
  search: 'M11 4a7 7 0 1 0 0 14a7 7 0 1 0 0-14M20 20l-4-4',
  arrow: 'M5 12h14M13 6l6 6-6 6',
  xcircle: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18M9 9l6 6M15 9l-6 6',
  circle: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18',
  send: 'M21 3L10 14M21 3l-7 18-4-7-7-4z',
  inbox: 'M3 13h5l1 3h6l1-3h5M5 5h14l2 8v6a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-6z',
};

export function icon(name, size = 18) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.8');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', ICONS[name] || ICONS.arrow);
  svg.append(path);
  return svg;
}

// ---------------------------------------------------------------------------------------------
// Texto e datas
// ---------------------------------------------------------------------------------------------
export const str = (value, max = 600) =>
  typeof value === 'string' ? value.trim().slice(0, max) : '';
export const list = (value, max) => (Array.isArray(value) ? value.slice(0, max) : []);
export const oneOf = (value, options, fallback) => (options.includes(value) ? value : fallback);
export const nowIso = () => new Date().toISOString();
export const newId = () => crypto.randomUUID();

/** Data local (AAAA-MM-DD); nunca toISOString, que vira o dia em UTC. */
export function todayLocal(date = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`;
}

const MONTHS = [
  'jan.',
  'fev.',
  'mar.',
  'abr.',
  'maio',
  'jun.',
  'jul.',
  'ago.',
  'set.',
  'out.',
  'nov.',
  'dez.',
];

export function formatDate(value) {
  const m = /^(\d{4})-(\d{2})(?:-(\d{2}))?/.exec(value || '');
  if (!m) return 'sem data';
  const month = MONTHS[Number(m[2]) - 1] || m[2];
  return m[3] ? `${Number(m[3])} ${month} ${m[1]}` : `${month} ${m[1]}`;
}

export function formatWhen(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
}

export function formatDay(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('pt-BR', { day: 'numeric', month: 'short' });
}

export function formatDuration(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return '';
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s`;
}

export function plural(count, one, many) {
  return `${count} ${count === 1 ? one : many}`;
}

export function greeting(date = new Date()) {
  const hour = date.getHours();
  if (hour < 5) return 'Boa noite';
  if (hour < 12) return 'Bom dia';
  if (hour < 18) return 'Boa tarde';
  return 'Boa noite';
}

export function hostOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '').toLowerCase();
  } catch {
    return '';
  }
}

/** Chave para comparar URLs: sem protocolo, sem www, sem barra final, sem âncora. */
export function urlKey(url) {
  try {
    const u = new URL(String(url).trim());
    return (
      u.hostname.replace(/^www\./, '') +
      u.pathname.replace(/\/+$/, '') +
      u.search
    ).toLowerCase();
  } catch {
    return String(url || '')
      .trim()
      .toLowerCase();
  }
}

export function extractUrls(text) {
  return String(text || '').match(/https?:\/\/[^\s"'<>\\)\]]+/g) || [];
}

// O ESC (\x1b) é o próprio alvo: tira as cores que o Claude Code põe na saída do terminal.
// eslint-disable-next-line no-control-regex
export const stripAnsi = (s) => String(s).replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '');

export function parseJsonLoose(text) {
  if (typeof text !== 'string') return null;
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(text);
  const body = fenced ? fenced[1] : text;
  const start = body.indexOf('{');
  const end = body.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(body.slice(start, end + 1));
  } catch {
    return null;
  }
}

/** Erros do app de desktop em pt-BR, sem detalhe interno. */
export function friendly(error) {
  const m = String(error?.message || error || '');
  if (m.startsWith('EPERM'))
    return 'O app não tem permissão para isso. Confira as permissões do app.';
  if (m.startsWith('ENOENT')) return 'Arquivo ou programa não encontrado.';
  if (m.startsWith('EAGAIN'))
    return 'O app está com processos demais abertos. Feche e abra o app de novo.';
  if (m.startsWith('ENOSYS'))
    return 'Rodar programas está desligado para este app neste computador.';
  if (m.startsWith('ENOTSUP')) return 'A janela do app precisa estar visível para isso.';
  if (m.startsWith('ESRCH')) return 'O processo já tinha terminado.';
  return 'Algo falhou ao falar com o computador.';
}

/** Pequeno emissor de eventos para avisar as telas quando os dados mudam. */
export function createBus() {
  const listeners = new Map();
  return {
    on(name, fn) {
      if (!listeners.has(name)) listeners.set(name, new Set());
      listeners.get(name).add(fn);
      return () => listeners.get(name)?.delete(fn);
    },
    emit(name, payload) {
      for (const fn of listeners.get(name) || []) {
        try {
          fn(payload);
        } catch (error) {
          console.error(error);
        }
      }
    },
  };
}

const focusLabel = (el) =>
  el.getAttribute('aria-label') || el.getAttribute('name') || el.textContent.trim().slice(0, 80);

/**
 * Troca o conteúdo de uma tela que se redesenha sozinha (andamento ao vivo) sem tirar o foco do
 * teclado: volta ao controle de mesmo tipo e mesmo rótulo, na mesma posição.
 */
export function replaceKeepingFocus(root, ...nodes) {
  const el = document.activeElement;
  if (!el || el === root || !root.contains(el)) return root.replaceChildren(...nodes);
  const tag = el.tagName.toLowerCase();
  const label = focusLabel(el);
  const index = [...root.querySelectorAll(tag)].filter((n) => focusLabel(n) === label).indexOf(el);
  root.replaceChildren(...nodes);
  const same = [...root.querySelectorAll(tag)].filter((n) => focusLabel(n) === label);
  same[Math.max(0, index)]?.focus({ preventScroll: true });
}

/**
 * Deixa os filhos de `parent` iguais a `kids` mexendo só no que mudou (nós reaproveitados ficam
 * onde estão; um nó novo entra no lugar certo). Para listas que se atualizam ao vivo.
 */
export function syncChildren(parent, kids) {
  kids.forEach((kid, i) => {
    const at = parent.childNodes[i];
    if (at !== kid) parent.insertBefore(kid, at || null);
  });
  while (parent.childNodes.length > kids.length) parent.lastChild.remove();
}
