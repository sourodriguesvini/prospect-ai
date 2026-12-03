// Monitoramento (A6): empresas para olhar de novo, com o prazo pelo último veredito, e as novidades
// (o que mudou entre investigações e empresas novas dos monitoramentos do Descobrir). Nada é
// investigado sozinho: "Investigar de novo" é você quem aperta.
import { VERDICTS } from '../lib/catalog.js';
import { dbMessage, bus, companyById, store } from '../lib/store.js';
import { canRun, engine } from '../lib/engine.js';
import { formatDay, formatWhen, h, plural, replaceKeepingFocus } from '../lib/dom.js';
import { startAnalysis } from '../services/companies.js';
import {
  WATCH_CADENCE_DAYS,
  filterMonitoringFeed,
  monitoringFeed,
  watchChanges,
  watchList,
} from '../services/monitoring.js';
import { badge, card, emptyState, loading, pageHead } from '../ui/parts.js';
import { PROSPECT_DECISION_LABELS } from '../vendor/dominio.js';

const FEED_FILTERS = { all: 'Tudo', companies: 'Empresas', discovery: 'Descobrir' };
const WATCH_FILTERS = { due: 'Vencidas', all: 'Todas' };
const PAGE = 40;

const demo = (isDemo) => (isDemo ? badge('DEMO', 'warning') : null);

function stateBadge(item) {
  if (item.state === 'running') return badge('Investigação em andamento', 'accent');
  if (item.state === 'due')
    return badge(
      item.days === 0 ? 'Vence hoje' : `Vencida há ${plural(item.days, 'dia', 'dias')}`,
      'warning',
    );
  return badge(`Em dia · faltam ${plural(item.days, 'dia', 'dias')}`);
}

function tabs(label, options, current, onPick) {
  return h(
    'div',
    { class: 'tabs', role: 'group', 'aria-label': label },
    Object.entries(options).map(([key, text]) =>
      h(
        'button',
        {
          class: 'btn ghost small',
          type: 'button',
          'aria-pressed': current === key ? 'true' : 'false',
          onclick: () => onPick(key),
        },
        text,
      ),
    ),
  );
}

export function mount(root) {
  const s = {
    watchFilter: null,
    shown: PAGE,
    feedFilter: 'all',
    changes: null,
    changesError: '',
    notice: '',
    focusKey: null,
    stop: null,
    ready: canRun(),
  };

  const subscribe = () => {
    if (s.stop || !store.db) return;
    s.stop = watchChanges(
      (docs) => {
        s.changes = docs;
        s.changesError = '';
        render();
      },
      (state, message) => {
        if (state !== 'error') return;
        s.changesError = message;
        render();
      },
    );
  };

  const busyReason = () =>
    engine.run
      ? 'O Claude Code está ocupado com outra tarefa. "Investigar de novo" volta quando ela terminar.'
      : engine.status === 'not-desktop'
        ? '"Investigar de novo" só funciona no app instalado no computador: aqui no navegador dá para consultar a lista e as novidades.'
        : 'O Claude Code não está pronto. Confira em Configurações › Motor.';

  async function reinvestigate(companyId) {
    const company = companyById(companyId);
    if (!company) return;
    s.notice = '';
    // O botão vira "Acompanhar": o foco segue para ele (mesma linha, data-acao).
    s.focusKey = companyId;
    try {
      await startAnalysis(company);
    } catch (e) {
      s.notice = e?.code ? dbMessage(e) : e.message;
    }
    render();
  }

  const watchRow = (item) =>
    h(
      'li',
      { class: 'row-item watch-item' },
      h(
        'div',
        { class: 'main' },
        h(
          'span',
          { class: 'title' },
          h('a', { href: `#empresa-${item.companyId}` }, item.companyName),
        ),
        h(
          'span',
          { class: 'sub' },
          `${PROSPECT_DECISION_LABELS[item.decision] || VERDICTS[item.verdict]?.label || 'Sem veredito'} · a cada ${WATCH_CADENCE_DAYS[item.cadence]} dias${item.lossNote ? ` (pela última perda: ${item.lossNote.toLowerCase()})` : ''} · investigada em ${formatDay(item.lastInvestigatedAt)}`,
        ),
        h('span', { class: 'actions-row' }, stateBadge(item), demo(item.isDemo)),
      ),
      item.state === 'running'
        ? h(
            'a',
            {
              class: 'btn ghost small',
              href: `#empresa-${item.companyId}`,
              'aria-label': `Acompanhar a investigação de ${item.companyName}`,
              'data-acao': item.companyId,
            },
            'Acompanhar',
          )
        : h(
            'button',
            {
              class: `btn small ${item.state === 'due' ? '' : 'ghost'}`.trim(),
              type: 'button',
              'aria-label': `Investigar ${item.companyName} de novo`,
              'data-acao': item.companyId,
              disabled: !canRun() || !store.db,
              onclick: (event) => {
                event.currentTarget.disabled = true;
                reinvestigate(item.companyId);
              },
            },
            'Investigar de novo',
          ),
    );

  const watchCard = () => {
    const desc =
      'A frequência vem da decisão do último dossiê: a cada 7 dias para "Prospectar agora" e "Investigar mais"; a cada 30 para "Monitorar" e "Baixa prioridade"; "Não prospectar" sai da lista. Se a última oportunidade foi perdida por recusa, passa a no máximo a cada 30 dias; por restrição de contato, sai da lista. Investigação antiga, sem dossiê, segue o veredito: 7 dias para "Vale abordar", 30 para os outros. Nada é investigado sozinho: você decide quando, e o Claude Code faz uma investigação por vez.';
    if (store.state !== 'ready' || !store.rel.ready)
      return card('Para olhar de novo', { desc }, loading('Lendo as empresas…'));
    const { items, left, capped } = watchList();
    const due = items.filter((i) => i.state !== 'upcoming');
    const filter = s.watchFilter || (due.length ? 'due' : 'all');
    const shown = filter === 'due' ? due : items;
    const parts = [];
    if (!items.length) {
      parts.push(
        emptyState(
          'Nenhuma empresa acompanhada ainda.',
          'Toda empresa investigada entra aqui sozinha, com o prazo pela decisão do dossiê.',
          h('a', { class: 'btn small', href: '#empresas' }, 'Ir para Empresas'),
        ),
      );
    } else {
      if (!canRun()) parts.push(h('p', { class: 'small muted' }, busyReason()));
      if (!shown.length)
        parts.push(
          emptyState(
            'Nenhuma empresa vencida.',
            `${plural(items.length, 'empresa acompanhada está', 'empresas acompanhadas estão')} em dia.`,
          ),
        );
      else
        parts.push(
          h('ul', { class: 'rows', style: 'list-style:none; margin:0; padding:0' }, [
            ...shown.slice(0, s.shown).map(watchRow),
          ]),
        );
      if (shown.length > s.shown)
        parts.push(
          h(
            'button',
            {
              class: 'btn ghost small',
              type: 'button',
              onclick: () => {
                s.shown += PAGE;
                render();
              },
            },
            `Mostrar mais (${shown.length - s.shown} restantes)`,
          ),
        );
    }
    if (left)
      parts.push(
        h(
          'p',
          { class: 'small muted' },
          `${plural(left, 'empresa fica', 'empresas ficam')} fora da lista: oportunidade ganha, "Não contatar", decisão de não prospectar ou perda por restrição de contato.`,
        ),
      );
    if (capped)
      parts.push(
        h(
          'p',
          { class: 'small muted' },
          'A lista lê as 1.000 empresas atualizadas mais recentemente.',
        ),
      );
    return card(
      'Para olhar de novo',
      {
        desc,
        actions: items.length
          ? [
              tabs(
                'Quais empresas mostrar',
                {
                  due: `${WATCH_FILTERS.due} (${due.length})`,
                  all: `${WATCH_FILTERS.all} (${items.length})`,
                },
                filter,
                (key) => {
                  s.watchFilter = key;
                  s.shown = PAGE;
                  render();
                },
              ),
            ]
          : [],
      },
      ...parts,
    );
  };

  const changeEntry = (item) =>
    h(
      'li',
      {},
      h(
        'div',
        { class: 'feed-head' },
        h('strong', {}, h('a', { href: `#empresa-${item.companyId}` }, item.companyName)),
        demo(item.isDemo),
        h('span', { class: 'when' }, formatWhen(item.occurredAt)),
      ),
      item.changes.filter((c) => c.kind !== 'model_note').length
        ? h(
            'ul',
            {},
            item.changes.filter((c) => c.kind !== 'model_note').map((c) => h('li', {}, c.text)),
          )
        : h(
            'p',
            { class: 'small muted' },
            'O sistema não viu mudança no veredito, no site nem nos acontecimentos com fonte.',
          ),
      ...item.changes
        .filter((c) => c.kind === 'model_note')
        .map((c) =>
          h('p', { class: 'small note' }, badge('Leitura do Claude', 'accent'), ' ', c.text),
        ),
      item.unavailable.length
        ? h('p', { class: 'small muted' }, item.unavailable.map((c) => c.text).join(' '))
        : null,
      h('a', { class: 'linkish small', href: `#empresa-${item.companyId}` }, 'Ver o dossiê novo'),
    );

  const noveltyEntry = (item) =>
    h(
      'li',
      {},
      h(
        'div',
        { class: 'feed-head' },
        h('strong', {}, item.monitorName),
        demo(item.isDemo),
        h('span', { class: 'when' }, formatWhen(item.occurredAt)),
      ),
      h(
        'p',
        { class: 'small' },
        `O monitoramento achou ${plural(item.newCompanies, 'empresa nova', 'empresas novas')}.`,
      ),
      h('a', { class: 'linkish small', href: `#pesquisa-${item.runId}` }, 'Ver a pesquisa'),
    );

  const feedCard = () => {
    const desc =
      'O que mudou quando uma empresa foi investigada de novo e as empresas novas que os monitoramentos do Descobrir acharam. As mudanças são comparadas pelo sistema; o que o Claude disse que mudou vem marcado como leitura dele.';
    const actions = [
      tabs('Filtrar novidades', FEED_FILTERS, s.feedFilter, (key) => {
        s.feedFilter = key;
        render();
      }),
    ];
    if (!store.db) return card('Novidades', { desc }, emptyState('Sem armazenamento.'));
    if (s.changesError)
      return card(
        'Novidades',
        { desc },
        h('div', { class: 'box bad', role: 'alert' }, s.changesError),
      );
    if (!s.changes || !store.discoveryReady)
      return card('Novidades', { desc }, loading('Lendo as novidades…'));
    const items = filterMonitoringFeed(monitoringFeed(s.changes), s.feedFilter);
    return card(
      'Novidades',
      { desc, actions },
      items.length
        ? h(
            'ul',
            { class: 'feed' },
            items.map((item) =>
              item.kind === 'company_change' ? changeEntry(item) : noveltyEntry(item),
            ),
          )
        : emptyState(
            s.feedFilter === 'discovery'
              ? 'Nenhum monitoramento achou empresa nova ainda.'
              : s.feedFilter === 'companies'
                ? 'Nenhuma mudança entre investigações ainda.'
                : 'Nada novo ainda.',
            'As novidades aparecem quando uma empresa é investigada de novo (a partir desta versão do app) ou quando um monitoramento do Descobrir acha empresas novas.',
          ),
    );
  };

  const render = () => {
    if (!root.isConnected) return;
    subscribe();
    s.ready = canRun();
    const nodes = [
      pageHead({
        back: ['#empresas', 'Empresas'],
        title: 'Monitoramento',
        sub: 'Empresas para olhar de novo e o que mudou desde a última investigação.',
      }),
      s.notice ? h('div', { class: 'box bad', role: 'alert' }, s.notice) : null,
      h('div', { class: 'grid-2' }, watchCard(), feedCard()),
    ].filter(Boolean);
    // O controle da linha muda (Investigar ↔ Acompanhar) e fica desligado enquanto o motor está
    // ocupado: a chave fica guardada até ele poder receber o foco de volta.
    const active = document.activeElement;
    if (root.contains(active) && active.dataset?.acao) s.focusKey = active.dataset.acao;
    replaceKeepingFocus(root, ...nodes);
    if (!s.focusKey) return;
    const now = document.activeElement;
    if (now && now !== document.body) {
      s.focusKey = null;
      return;
    }
    const el = root.querySelector(`[data-acao="${CSS.escape(s.focusKey)}"]`);
    if (!el) s.focusKey = null;
    else if (!el.disabled) {
      el.focus({ preventScroll: true });
      if (document.activeElement === el) s.focusKey = null;
    }
  };

  render();
  const offs = [
    bus.on('companies', render),
    bus.on('discovery', render),
    bus.on('relationship', render),
    bus.on('analysis', render),
    // O motor avisa a cada passo da tarefa: só redesenha quando muda se dá para investigar.
    bus.on('engine', () => {
      if (canRun() !== s.ready) render();
    }),
  ];
  return {
    destroy: () => {
      offs.forEach((off) => off());
      s.stop?.();
    },
  };
}
