// Prospector com o Claude Code (ADR-0022): moldura, menu, rotas, paleta de comandos e atalhos.
// Motor: o Claude Code deste computador (lib/engine.js). Dados: banco do artefato no claude.ai,
// só o dono lê e escreve (lib/store.js). Nada sai daqui sem aprovação; esta fatia não envia nada.
import { $, h, icon } from './lib/dom.js';
import { engine, initEngine } from './lib/engine.js';
import { bus, initStore, loadConfig, saveConfig, store } from './lib/store.js';
import {
  NAV_GROUPS,
  PAGE_TITLES,
  SHORTCUTS,
  activeFor,
  allItems,
  hrefFor,
  parseHash,
} from './nav.js';
import { activeCopilot, initCopilot } from './services/copilot.js';
import { activeDiscovery, recoverInterrupted, startScheduler } from './services/discovery.js';
import { activeRelationship, approvalQueue } from './services/relationship.js';
import { activeResearch, initResearch } from './services/research.js';
import { engineBanner, engineSummary } from './ui/engine-ui.js';
import * as configuracoes from './views/configuracoes.js';
import * as conformidade from './views/conformidade.js';
import * as conversas from './views/conversas.js';
import * as copiloto from './views/copiloto.js';
import * as descobrir from './views/descobrir.js';
import * as email from './views/email.js';
import * as empresas from './views/empresas.js';
import * as estrategia from './views/estrategia.js';
import * as hoje from './views/hoje.js';
import * as importar from './views/importar.js';
import * as monitoramento from './views/monitoramento.js';
import * as pessoas from './views/pessoas.js';
import * as planned from './views/planned.js';
import * as resultados from './views/resultados.js';

const VIEWS = {
  hoje,
  descobrir,
  'descobrir-empresas': descobrir,
  'descobrir-monitoramentos': descobrir,
  pesquisa: descobrir,
  encontrada: descobrir,
  empresas,
  empresa: empresas,
  configuracoes,
  motor: configuracoes,
  historico: configuracoes,
  importar,
  estrategia,
  'oferta-nova': estrategia,
  oferta: estrategia,
  'oferta-editar': estrategia,
  rubrica: estrategia,
  score: estrategia,
  'icp-novo': estrategia,
  icp: estrategia,
  voz: estrategia,
  cases: estrategia,
  'case-novo': estrategia,
  case: estrategia,
  conformidade,
  lia: conformidade,
  optout: conformidade,
  conversas,
  'conversas-andamento': conversas,
  'conversas-funil': conversas,
  aprovacoes: conversas,
  oportunidade: conversas,
  abordagem: conversas,
  email,
  copiloto,
  pessoas,
  resultados,
  monitoramento,
};
const viewFor = (name) => VIEWS[name] || planned;

const ui = { route: null, view: null, module: null, drawer: false, palette: null };

// -------------------------------------------------------------------------------------------
// Moldura
// -------------------------------------------------------------------------------------------
const sidebar = $('#menu-lateral');
const scrim = $('.scrim');
const viewRoot = $('#view');
const engineSlot = $('#engine-slot');
const menuButton = $('#btn-menu');

const reviewCount = () => (store.rel.ready ? approvalQueue().toReview.length : 0);

function navLink(item, { active, inSection, nested }) {
  const count =
    item.route === 'empresas' && engine.run?.context?.companyId
      ? h('span', { class: 'count', 'aria-label': 'uma investigação em andamento' }, '1')
      : item.route === 'descobrir' && activeDiscovery.runId
        ? h('span', { class: 'count', 'aria-label': 'uma pesquisa em andamento' }, '1')
        : item.route === 'conversas' && (activeRelationship.kind || reviewCount())
          ? h(
              'span',
              {
                class: 'count',
                'aria-label': activeRelationship.kind
                  ? 'o Claude está escrevendo'
                  : `${reviewCount()} rascunho(s) para revisar`,
              },
              activeRelationship.kind ? '…' : String(reviewCount()),
            )
          : item.route === 'copiloto' && (activeCopilot.threadId || activeResearch.researchId)
            ? h(
                'span',
                {
                  class: 'count',
                  'aria-label': activeCopilot.threadId
                    ? 'o Copiloto está respondendo'
                    : 'uma pesquisa de pessoas em andamento',
                },
                '…',
              )
            : null;
  return h(
    'a',
    {
      class: `nav-link${inSection ? ' in-section' : ''}`,
      href: `#${item.route}`,
      'aria-current': active ? 'page' : null,
      title: item.shortcut ? `${item.label} · G ${item.shortcut.toUpperCase()}` : item.label,
      onclick: () => closeDrawer('content'),
    },
    h('span', { class: 'ic' }, icon(item.icon, nested ? 16 : 18)),
    h('span', { class: 'lbl' }, item.label),
    count,
    item.slice ? h('span', { class: 'soon' }, item.slice) : null,
  );
}

function renderSidebar() {
  const { active, section } = activeFor(ui.route?.name || 'hoje');
  const eng = engineSummary();
  const theme = store.config.theme || '';
  sidebar.replaceChildren(
    h(
      'div',
      { class: 'sb-brand' },
      h(
        'a',
        { href: '#hoje', onclick: () => closeDrawer('content') },
        h('span', { class: 'tile-icon', 'aria-hidden': 'true' }, icon('target', 18)),
        h('span', {}, 'Prospector'),
      ),
      h(
        'button',
        {
          class: 'btn ghost small sb-close',
          type: 'button',
          'aria-label': 'Fechar menu',
          onclick: () => closeDrawer('menu'),
        },
        icon('close', 16),
      ),
    ),
    h(
      'div',
      { class: 'sb-search' },
      h(
        'button',
        {
          type: 'button',
          'aria-haspopup': 'dialog',
          'aria-keyshortcuts': 'Control+K',
          onclick: () => openPalette(),
        },
        icon('search', 16),
        h('span', {}, 'Buscar ou ir para…'),
        h('kbd', {}, 'Ctrl K'),
      ),
    ),
    h(
      'nav',
      { class: 'sb-nav', 'aria-label': 'Principal' },
      NAV_GROUPS.map((group) =>
        h(
          'div',
          { class: 'sb-group' },
          h('p', { id: `grupo-${group.id}` }, group.label),
          h(
            'ul',
            { 'aria-labelledby': `grupo-${group.id}` },
            group.items.map((item) => {
              const open = item.children && section === item.route;
              return h(
                'li',
                {},
                navLink(item, {
                  active: active === item.route,
                  inSection: open && active !== item.route,
                }),
                open
                  ? h(
                      'ul',
                      { class: 'sb-sub', 'aria-label': `Seções de ${item.label}` },
                      item.children.map((child) =>
                        h(
                          'li',
                          {},
                          navLink(child, { active: active === child.route, nested: true }),
                        ),
                      ),
                    )
                  : null,
              );
            }),
          ),
        ),
      ),
    ),
    h(
      'div',
      { class: 'sb-foot' },
      h(
        'a',
        {
          class: 'sys',
          href: '#motor',
          title: 'Motor: o Claude Code deste computador',
          onclick: () => closeDrawer('content'),
        },
        h('span', { class: `dot ${eng.tone}` }),
        h('span', { class: 'lbl' }, eng.text),
      ),
      h(
        'div',
        { class: 'theme-switch', role: 'group', 'aria-label': 'Tema' },
        [
          ['light', 'Claro'],
          ['dark', 'Escuro'],
          ['', 'Sistema'],
        ].map(([value, label]) =>
          h(
            'button',
            {
              type: 'button',
              'aria-pressed': theme === value ? 'true' : 'false',
              onclick: () => setTheme(value),
            },
            label,
          ),
        ),
      ),
    ),
  );
}

function applyTheme() {
  const theme = store.config.theme || '';
  if (theme) document.documentElement.dataset.theme = theme;
  else delete document.documentElement.dataset.theme;
}

async function setTheme(value) {
  store.config.theme = value;
  applyTheme();
  renderSidebar();
  try {
    await saveConfig({ theme: value });
  } catch {
    // tema vale nesta sessão mesmo sem salvar
  }
}

function renderEngineSlot() {
  const banner = engineBanner();
  engineSlot.replaceChildren(...(banner ? [banner] : []));
}

function openDrawer() {
  ui.drawer = true;
  sidebar.dataset.open = 'true';
  scrim.dataset.open = 'true';
  sidebar.setAttribute('role', 'dialog');
  sidebar.setAttribute('aria-modal', 'true');
  menuButton.setAttribute('aria-expanded', 'true');
  sidebar.querySelector('.sb-close')?.focus();
}

function closeDrawer(focus) {
  if (!ui.drawer) return;
  ui.drawer = false;
  sidebar.dataset.open = 'false';
  scrim.dataset.open = 'false';
  sidebar.setAttribute('role', 'complementary');
  sidebar.removeAttribute('aria-modal');
  menuButton.setAttribute('aria-expanded', 'false');
  if (focus === 'menu') menuButton.focus();
  else if (focus === 'content')
    requestAnimationFrame(() => $('#conteudo').focus({ preventScroll: true }));
}

// -------------------------------------------------------------------------------------------
// Rotas
// -------------------------------------------------------------------------------------------
function route() {
  const next = parseHash();
  const module = viewFor(next.name);
  const sameModule = ui.module === module && module !== planned && module !== configuracoes;
  ui.route = next;
  if (sameModule && ui.view?.update) {
    ui.view.update(next);
  } else {
    ui.view?.destroy?.();
    ui.module = module;
    viewRoot.replaceChildren();
    ui.view = module.mount(viewRoot, next) || {};
    window.scrollTo({ top: 0 });
  }
  const item = allItems().find((i) => i.route === next.name);
  document.title = `${item?.label || PAGE_TITLES[next.name] || 'Prospector'} · Prospector`;
  renderSidebar();
}

// -------------------------------------------------------------------------------------------
// Paleta de comandos (Ctrl+K)
// -------------------------------------------------------------------------------------------
const fold = (s) =>
  String(s || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();

function score(text, term) {
  const t = fold(text);
  if (!term) return 1;
  if (t.startsWith(term)) return 4;
  if (t.split(/\s+/).some((w) => w.startsWith(term))) return 3;
  if (t.includes(term)) return 2;
  return 0;
}

function paletteEntries(term) {
  const screens = [
    ...allItems(),
    { route: 'aprovacoes', label: 'Aprovações', icon: 'check' },
    { route: 'monitoramento', label: 'Monitoramento', icon: 'eye' },
    { route: 'descobrir-empresas', label: 'Empresas encontradas', icon: 'compass' },
    { route: 'descobrir-monitoramentos', label: 'Monitoramentos do Descobrir', icon: 'eye' },
  ].map((i) => ({
    group: 'Telas',
    label: i.label,
    icon: i.icon,
    run: () => (location.hash = `#${i.route}`),
  }));
  const prospects = store.prospects
    .filter((p) => p.status !== 'dismissed')
    .map((p) => ({
      group: 'Empresas encontradas',
      label: p.displayName,
      hint: [p.city, p.segment].filter(Boolean).join(' · '),
      icon: 'compass',
      keywords: `${p.city || ''} ${p.domain || ''} ${p.segment || ''}`,
      run: () => (location.hash = hrefFor('encontrada', p.id)),
    }));
  const companies = store.companies.map((c) => ({
    group: 'Empresas',
    label: c.name,
    hint: [c.city, c.sector].filter(Boolean).join(' · '),
    icon: 'building',
    keywords: `${c.city || ''} ${c.website || ''} ${c.sector || ''}`,
    run: () => (location.hash = hrefFor('empresa', c.id)),
  }));
  const actions = [
    { group: 'Criar', label: 'Adicionar empresa', icon: 'plus', run: () => newCompany() },
    { group: 'Criar', label: 'Nova pesquisa no Descobrir', icon: 'search', run: () => newSearch() },
    {
      group: 'Criar',
      label: 'Nova conversa no Copiloto',
      icon: 'sparkle',
      run: () => (location.hash = '#copiloto'),
    },
    {
      group: 'Telas',
      label: 'Pesquisas de pessoas',
      icon: 'search',
      run: () => (location.hash = '#pessoas'),
    },
    { group: 'Interface', label: 'Tema claro', icon: 'today', run: () => setTheme('light') },
    { group: 'Interface', label: 'Tema escuro', icon: 'today', run: () => setTheme('dark') },
    { group: 'Interface', label: 'Tema do sistema', icon: 'today', run: () => setTheme('') },
    { group: 'Interface', label: 'Atalhos de teclado', icon: 'menu', run: () => openPalette('?') },
  ];
  const t = fold(term.trim());
  return [...screens, ...companies.slice(0, t ? 1000 : 5), ...(t ? prospects : []), ...actions]
    .map((e) => ({
      ...e,
      s: Math.max(score(e.label, t), e.keywords ? score(e.keywords, t) - 1 : 0),
    }))
    .filter((e) => e.s > 0)
    .sort((a, b) => b.s - a.s)
    .slice(0, 30);
}

function newSearch() {
  location.hash = '#descobrir';
  requestAnimationFrame(() => viewRoot.querySelector('#d-request')?.focus());
}

function newCompany() {
  location.hash = '#empresas';
  requestAnimationFrame(() => viewRoot.querySelector('.page-head .btn')?.click());
}

function openPalette(mode) {
  closePalette();
  const returnTo = document.activeElement;
  if (mode === '?') {
    const rows = [
      ['Ctrl K', 'Buscar ou ir para'],
      [
        'G e depois H, D, E, C, I, R ou S',
        'Ir para Hoje, Descobrir, Empresas, Conversas, Copiloto, Resultados ou Configurações',
      ],
      ['?', 'Esta lista'],
      ['Esc', 'Fechar'],
    ];
    const box = h(
      'div',
      { class: 'box', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Atalhos de teclado' },
      h('h2', { style: 'padding: 8px 8px 0' }, 'Atalhos de teclado'),
      h(
        'ul',
        {},
        rows.map(([k, v]) =>
          h(
            'li',
            { style: 'display:flex; gap:12px; justify-content:space-between; padding:8px' },
            h('span', {}, v),
            h('kbd', {}, k),
          ),
        ),
      ),
      h(
        'button',
        {
          class: 'btn ghost small',
          type: 'button',
          style: 'justify-self:end',
          onclick: closePalette,
        },
        'Fechar',
      ),
    );
    ui.palette = {
      el: h(
        'div',
        { class: 'palette', onclick: (e) => e.target === ui.palette?.el && closePalette() },
        box,
      ),
      returnTo,
    };
    document.body.append(ui.palette.el);
    box.querySelector('button').focus();
    return;
  }
  let selected = 0;
  let entries = [];
  const list = h('ul', { role: 'listbox', id: 'paleta-lista', 'aria-label': 'Resultados' });
  const input = h('input', {
    type: 'search',
    placeholder: 'Buscar telas, empresas e ações',
    'aria-label': 'Buscar ou ir para',
    role: 'combobox',
    'aria-expanded': 'true',
    'aria-controls': 'paleta-lista',
    autocomplete: 'off',
    oninput: () => {
      selected = 0;
      fill();
    },
    onkeydown: (event) => {
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        selected = Math.min(entries.length - 1, selected + 1);
        mark();
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        selected = Math.max(0, selected - 1);
        mark();
      } else if (event.key === 'Enter') {
        event.preventDefault();
        choose(entries[selected]);
      }
    },
  });
  const choose = (entry) => {
    if (!entry) return;
    closePalette(false);
    entry.run();
  };
  const mark = () => {
    list.querySelectorAll('button').forEach((b, i) => {
      b.setAttribute('aria-selected', String(i === selected));
      if (i === selected) {
        b.scrollIntoView({ block: 'nearest' });
        input.setAttribute('aria-activedescendant', b.id);
      }
    });
  };
  const fill = () => {
    entries = paletteEntries(input.value);
    let lastGroup = '';
    const kids = [];
    entries.forEach((e, i) => {
      if (e.group !== lastGroup) {
        lastGroup = e.group;
        kids.push(
          h(
            'li',
            { role: 'presentation', class: 'small muted', style: 'padding: 8px 12px 2px' },
            e.group,
          ),
        );
      }
      kids.push(
        h(
          'li',
          { role: 'presentation' },
          h(
            'button',
            {
              type: 'button',
              role: 'option',
              id: `paleta-${i}`,
              'aria-selected': String(i === selected),
              tabindex: '-1',
              onclick: () => choose(e),
            },
            icon(e.icon, 16),
            h(
              'span',
              {
                style:
                  'flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap',
              },
              e.label,
            ),
            e.hint ? h('span', { class: 'small muted palette-hint' }, e.hint) : null,
          ),
        ),
      );
    });
    if (!entries.length)
      kids.push(h('li', { class: 'muted small', style: 'padding: 12px' }, 'Nada encontrado.'));
    list.replaceChildren(...kids);
    mark();
  };
  const box = h(
    'div',
    { class: 'box', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Buscar ou ir para' },
    input,
    list,
  );
  ui.palette = {
    el: h(
      'div',
      { class: 'palette', onclick: (e) => e.target === ui.palette?.el && closePalette() },
      box,
    ),
    returnTo,
  };
  document.body.append(ui.palette.el);
  fill();
  input.focus();
}

function closePalette(restoreFocus = true) {
  if (!ui.palette) return;
  const { el, returnTo } = ui.palette;
  ui.palette = null;
  el.remove();
  if (restoreFocus) returnTo?.focus?.();
}

// -------------------------------------------------------------------------------------------
// Atalhos
// -------------------------------------------------------------------------------------------
const isTyping = (target) =>
  target instanceof HTMLElement &&
  (target.isContentEditable || Boolean(target.closest('input, textarea, select')));
let sequenceAt = 0;
document.addEventListener('keydown', (event) => {
  if (event.defaultPrevented || event.repeat) return;
  const key = event.key.toLowerCase();
  const modifier = event.ctrlKey || event.metaKey;
  if (event.key === 'Escape') {
    if (ui.palette) {
      event.preventDefault();
      closePalette();
    } else if (ui.drawer) {
      event.preventDefault();
      closeDrawer('menu');
    }
    return;
  }
  if (modifier && !event.altKey && !event.shiftKey && key === 'k') {
    event.preventDefault();
    if (ui.palette) closePalette();
    else {
      closeDrawer();
      openPalette();
    }
    return;
  }
  if (modifier && !event.altKey && !event.shiftKey && key === 'b') {
    if (window.matchMedia('(max-width: 860px)').matches) {
      event.preventDefault();
      if (ui.drawer) closeDrawer('menu');
      else openDrawer();
    }
    return;
  }
  if (modifier || event.altKey || ui.palette || ui.drawer || isTyping(event.target)) return;
  if (event.key === '?') {
    event.preventDefault();
    openPalette('?');
    return;
  }
  if (sequenceAt && Date.now() - sequenceAt < 1200) {
    sequenceAt = 0;
    const target = SHORTCUTS.get(key);
    if (target) {
      event.preventDefault();
      location.hash = `#${target}`;
    }
    return;
  }
  sequenceAt = key === 'g' ? Date.now() : 0;
});

// Prende o foco na gaveta aberta (celular).
sidebar.addEventListener('keydown', (event) => {
  if (!ui.drawer || event.key !== 'Tab') return;
  const items = [...sidebar.querySelectorAll('a[href], button:not([disabled])')].filter(
    (el) => el.getClientRects().length,
  );
  const first = items[0];
  const last = items.at(-1);
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
});

menuButton.addEventListener('click', openDrawer);
$('#btn-search').addEventListener('click', () => openPalette());
scrim.addEventListener('click', () => closeDrawer('menu'));
window.addEventListener('hashchange', () => {
  closePalette(false);
  route();
});

// Aviso passageiro (por exemplo, dossiê pronto mas não salvo).
let toastTimer = null;
bus.on('notice', (text) => {
  $('.toast')?.remove();
  clearTimeout(toastTimer);
  const el = h(
    'div',
    { class: 'toast', role: 'status' },
    h('span', {}, text),
    h(
      'button',
      { class: 'linkish', type: 'button', style: 'color: inherit', onclick: () => el.remove() },
      'Fechar',
    ),
  );
  document.body.append(el);
  toastTimer = setTimeout(() => el.remove(), 12000);
});
bus.on('engine', () => {
  renderEngineSlot();
  renderSidebar();
});
bus.on('analysis', renderSidebar);
bus.on('copilot-live', () => {
  // Só o começo e o fim de uma resposta mudam o menu (não cada pedaço do texto).
  const on = !!activeCopilot.threadId;
  if (on !== ui.copilotOn) {
    ui.copilotOn = on;
    renderSidebar();
  }
});
bus.on('research', (key) => key === 'active' && renderSidebar());
bus.on('relationship-run', renderSidebar);
let relTimer = null;
bus.on('relationship', () => {
  clearTimeout(relTimer);
  relTimer = setTimeout(renderSidebar, 150);
});
// Descobrir: a agenda dos monitoramentos e a recuperação de pesquisas interrompidas só começam
// quando as três listas chegaram do banco.
let discoveryStarted = false;
bus.on('discovery', (key) => {
  if (key === 'active') renderSidebar();
  if (!discoveryStarted && store.discoveryReady && store.db) {
    discoveryStarted = true;
    recoverInterrupted();
    startScheduler();
  }
});
bus.on('config', applyTheme);

// -------------------------------------------------------------------------------------------
// Início
// -------------------------------------------------------------------------------------------
function drawIcon() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const g = canvas.getContext('2d');
  const grad = g.createLinearGradient(0, 0, 256, 256);
  grad.addColorStop(0, '#cf4614');
  grad.addColorStop(0.55, '#c2410c');
  grad.addColorStop(1, '#b53a0c');
  g.fillStyle = grad;
  g.beginPath();
  g.roundRect(0, 0, 256, 256, 64);
  g.fill();
  g.strokeStyle = '#ffffff';
  g.lineWidth = 18;
  for (const r of [72, 40]) {
    g.beginPath();
    g.arc(128, 128, r, 0, Math.PI * 2);
    g.stroke();
  }
  g.fillStyle = '#ffffff';
  g.beginPath();
  g.arc(128, 128, 14, 0, Math.PI * 2);
  g.fill();
  return canvas.toDataURL('image/png');
}

async function boot() {
  route();
  renderEngineSlot();
  if (typeof claude === 'undefined' || !claude?.use) {
    initStore(null);
    await initEngine(null);
    return;
  }
  const [db, desktop] = await Promise.all([
    claude.use('db').catch(() => null),
    claude.use('desktop').catch(() => null),
  ]);
  if (db) {
    store.db = db;
    await loadConfig();
    applyTheme();
  }
  initStore(db);
  initCopilot(db);
  initResearch(db);
  desktop?.app?.dock?.setIcon?.(drawIcon()).catch(() => {});
  await initEngine(desktop);
  renderSidebar();
}

globalThis.__prospector = { store, engine, route, bus };
boot();
