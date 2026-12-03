// Configurações: visão geral (#configuracoes), Motor (#motor) e Histórico de ações (#historico).
// Estratégia, Conformidade e E-mail têm telas próprias (estrategia.js, conformidade.js, email.js).
import { ACTION_LABELS, ACTORS } from '../lib/audit.js';
import { formatWhen, h, icon, oneOf, str } from '../lib/dom.js';
import { detectEngine, engine } from '../lib/engine.js';
import { record } from '../lib/audit.js';
import { bus, dbMessage, saveConfig, store, watch } from '../lib/store.js';
import { NAV_GROUPS } from '../nav.js';
import { engineSummary } from '../ui/engine-ui.js';

const DETAILS = {
  motor: 'O Claude Code deste computador: caminho, modelo, esforço e pasta de trabalho.',
  estrategia: 'Ofertas, rubricas, modelo de score, ICP, voz da agência e cases.',
  conformidade: 'LIA e texto de opt-out, condições para abordar pessoas.',
  email: 'Quem assina, caixa de envio, senha protegida e conferência de entrega.',
  historico: 'Registro do que você, o Claude e o sistema fizeram.',
  importar:
    'Estratégia, empresas, "Não contatar", oportunidades e histórico de contato do app antigo.',
};

function overview(root) {
  const sections = NAV_GROUPS.find((g) => g.id === 'sistema').items[0].children;
  const render = () => {
    const eng = engineSummary();
    const demo = store.companies.filter((c) => c.isDemo).length;
    root.replaceChildren(
      h(
        'header',
        { class: 'page-head' },
        h(
          'div',
          {},
          h('h1', {}, 'Configurações'),
          h(
            'p',
            {},
            'Como o app trabalha, o que ele sabe sobre a agência e o registro do que foi feito.',
          ),
        ),
      ),
      h(
        'div',
        { class: 'tiles' },
        sections.map((s) =>
          h(
            'a',
            { class: 'tile', href: `#${s.route}` },
            h(
              'span',
              { style: 'display:flex; gap:10px; align-items:center; font-weight:600' },
              icon(s.icon, 20),
              s.label,
            ),
            h('span', { class: 'small muted' }, DETAILS[s.route] || ''),
            s.slice
              ? h(
                  'span',
                  { class: 'badge accent', style: 'width:fit-content' },
                  `chega na fatia ${s.slice}`,
                )
              : h('span', { class: 'badge success', style: 'width:fit-content' }, 'disponível'),
          ),
        ),
      ),
      h(
        'section',
        { class: 'card' },
        h('header', {}, h('h2', {}, 'Sistema')),
        h(
          'div',
          { class: 'pairs' },
          pairEl(
            'Motor',
            h(
              'span',
              { style: 'display:inline-flex; gap:8px; align-items:center' },
              h('span', { class: `dot ${eng.tone}` }),
              eng.text,
            ),
          ),
          pairEl(
            'Armazenamento',
            store.state === 'ready'
              ? `No claude.ai, só a sua conta lê e escreve. ${store.companies.length} empresa(s).`
              : store.state === 'missing'
                ? 'Indisponível aqui: entre na sua conta do Claude.'
                : store.state === 'error'
                  ? store.error
                  : 'Conectando…',
          ),
          pairEl(
            'Aprovação obrigatória',
            'Nada sai do app sem aprovação. O app não envia mensagens a prospects; você envia por fora e registra o contato.',
          ),
          pairEl(
            'Dados de exemplo',
            demo ? `${demo} empresa(s) marcada(s) como DEMO.` : 'Nenhum dado de exemplo.',
          ),
          pairEl(
            'Pesquisa',
            'Pelo Claude Code, só com pesquisa e leitura de páginas públicas. LinkedIn, Instagram, Facebook, TikTok e X não são abertos.',
          ),
        ),
      ),
    );
  };
  const offs = [bus.on('engine', render), bus.on('companies', render)];
  render();
  return { destroy: () => offs.forEach((off) => off()) };
}

function pairEl(label, value) {
  return h(
    'div',
    { class: 'pair' },
    h('span', { class: 'k' }, label),
    typeof value === 'string' ? h('span', {}, value) : value,
  );
}

function motor(root) {
  const c = store.config;
  const select = (name, options) =>
    h(
      'select',
      { name },
      options.map(([value, label]) =>
        h('option', { value, selected: (c[name] || '') === value }, label),
      ),
    );
  const status = h('p', { class: 'small', role: 'status' });
  const form = h(
    'form',
    {
      class: 'form',
      onsubmit: async (event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        const next = {
          claudePath: str(data.get('claudePath'), 400),
          model: oneOf(data.get('model'), ['', 'opus', 'sonnet', 'haiku'], ''),
          effort: oneOf(data.get('effort'), ['', 'low', 'medium', 'high'], ''),
          workdir: str(data.get('workdir'), 400),
        };
        try {
          await saveConfig(next);
          record('motor.ajustado', {
            summary: `modelo ${next.model || 'padrão'}, esforço ${next.effort || 'padrão'}`,
          });
          status.textContent = 'Ajustes salvos.';
          if (
            engine.desktop?.fs &&
            engine.status !== 'needs-permission' &&
            engine.status !== 'not-desktop'
          )
            detectEngine();
        } catch (error) {
          status.textContent = dbMessage(error);
        }
      },
    },
    h(
      'div',
      { class: 'pairs' },
      h(
        'label',
        { class: 'field' },
        h('span', {}, 'Modelo'),
        select('model', [
          ['', 'Padrão da sua conta'],
          ['opus', 'Opus (mais profundo)'],
          ['sonnet', 'Sonnet (equilíbrio)'],
          ['haiku', 'Haiku (mais rápido)'],
        ]),
      ),
      h(
        'label',
        { class: 'field' },
        h('span', {}, 'Esforço'),
        select('effort', [
          ['', 'Padrão'],
          ['low', 'Baixo'],
          ['medium', 'Médio'],
          ['high', 'Alto'],
        ]),
      ),
      h(
        'label',
        { class: 'field' },
        h(
          'span',
          {},
          'Caminho do claude.exe',
          h('span', { class: 'hint' }, ' (vazio = procurar sozinho)'),
        ),
        h('input', {
          type: 'text',
          name: 'claudePath',
          value: c.claudePath || '',
          placeholder: engine.path || 'C:\\Users\\…\\.local\\bin\\claude.exe',
        }),
      ),
      h(
        'label',
        { class: 'field' },
        h('span', {}, 'Pasta de trabalho', h('span', { class: 'hint' }, ' (vazio = padrão)')),
        h('input', {
          type: 'text',
          name: 'workdir',
          value: c.workdir || '',
          placeholder: engine.workdir || '',
        }),
      ),
    ),
    h(
      'p',
      { class: 'small muted' },
      'Cada tarefa conta no limite da sua assinatura do Claude. Opus pesquisa melhor e gasta mais do limite. O app recusa rodar com chave de API (cobrança por uso).',
    ),
    h(
      'div',
      { class: 'actions' },
      h('button', { class: 'btn', type: 'submit' }, 'Salvar'),
      h(
        'button',
        { class: 'btn ghost', type: 'button', onclick: () => detectEngine() },
        'Conferir o Claude Code',
      ),
    ),
    status,
  );
  const info = h('div', { class: 'pairs' });
  const renderInfo = () => {
    const eng = engineSummary();
    info.replaceChildren(
      pairEl(
        'Estado',
        h(
          'span',
          { style: 'display:inline-flex; gap:8px; align-items:center' },
          h('span', { class: `dot ${eng.tone}` }),
          eng.text,
        ),
      ),
      pairEl('Programa', engine.path || 'ainda não encontrado'),
      pairEl('Versão', engine.version || '—'),
      pairEl('Pasta de trabalho', engine.workdir || '—'),
      pairEl(
        'Ferramentas liberadas',
        'Pesquisa na internet e leitura de páginas públicas. Sem MCP, sem ganchos, sem histórico de sessão, sem comandos do terminal.',
      ),
    );
  };
  root.replaceChildren(
    h(
      'header',
      { class: 'page-head' },
      h(
        'div',
        {},
        h('h1', {}, 'Motor'),
        h(
          'p',
          {},
          'O Claude Code deste computador faz as pesquisas e escreve as análises, pela sua assinatura.',
        ),
      ),
    ),
    h('section', { class: 'card' }, h('header', {}, h('h2', {}, 'Como está')), info),
    h('section', { class: 'card' }, h('header', {}, h('h2', {}, 'Ajustes')), form),
  );
  renderInfo();
  const off = bus.on('engine', renderInfo);
  return { destroy: off };
}

function historico(root) {
  const list = h('div', { class: 'rows' });
  const state = h('p', { class: 'muted small', role: 'status' }, 'Carregando…');
  let filter = 'all';
  let entries = [];
  const render = () => {
    const items = entries.filter((e) => filter === 'all' || e.actor === filter);
    state.textContent = entries.length
      ? items.length
        ? ''
        : 'Nada com esse filtro.'
      : 'Nada registrado ainda.';
    list.replaceChildren(
      ...items.map((e) =>
        h(
          'div',
          { class: 'row-item' },
          h('span', { class: 'badge' }, ACTORS[e.actor] || e.actor),
          h(
            'span',
            { class: 'main' },
            h(
              'span',
              { class: 'title' },
              ACTION_LABELS[e.action] || e.action,
              e.target ? `: ${e.target}` : '',
            ),
            e.summary ? h('span', { class: 'sub' }, e.summary) : null,
          ),
          h('span', { class: 'small muted num' }, formatWhen(e.at)),
        ),
      ),
    );
  };
  root.replaceChildren(
    h(
      'header',
      { class: 'page-head' },
      h(
        'div',
        {},
        h('h1', {}, 'Histórico de ações'),
        h(
          'p',
          {},
          'O que você, o Claude e o sistema fizeram. O app só acrescenta registros; nenhuma tela edita ou apaga.',
        ),
      ),
    ),
    h(
      'section',
      { class: 'card' },
      h(
        'header',
        {},
        h('h2', {}, 'Últimas 300 ações'),
        h(
          'div',
          { class: 'tabs', role: 'group', 'aria-label': 'Filtrar por quem fez' },
          [['all', 'Todos'], ...Object.entries(ACTORS)].map(([key, label]) =>
            h(
              'button',
              {
                class: 'btn ghost small',
                type: 'button',
                'aria-pressed': filter === key ? 'true' : 'false',
                onclick: (event) => {
                  filter = key;
                  event.currentTarget.parentElement
                    .querySelectorAll('button')
                    .forEach((b) =>
                      b.setAttribute('aria-pressed', String(b === event.currentTarget)),
                    );
                  render();
                },
              },
              label,
            ),
          ),
        ),
      ),
      state,
      list,
    ),
  );
  if (!store.db) {
    state.textContent = 'O armazenamento no claude.ai não está disponível aqui.';
    return {};
  }
  const stop = watch(
    store.db.collection('auditoria').orderBy('at', 'desc').limit(300),
    (docs) => {
      entries = docs;
      render();
    },
    (st, message) => {
      state.textContent = message;
    },
  );
  return { destroy: stop };
}

export function mount(root, route) {
  if (route.name === 'motor') return motor(root);
  if (route.name === 'historico') return historico(root);
  return overview(root);
}
