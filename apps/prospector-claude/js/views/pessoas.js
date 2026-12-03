// Pesquisas de pessoas (A5): #pessoas (lista) e #pessoas-<id> (andamento, distribuição, achados com
// fonte e trecho, opt-out, prazo e exportação). Nada aqui contata ninguém.
import {
  RESEARCH_AUDIENCE_LABELS,
  RESEARCH_DISCARD_LABELS,
  RESEARCH_SEGMENT_LABELS,
  RESEARCH_STATUS_LABELS,
  RESEARCH_STOP_LABELS,
  regionsWithout,
} from '../vendor/dominio.js';
import { formatDate, formatWhen, h, icon, link, plural, replaceKeepingFocus } from '../lib/dom.js';
import { engine } from '../lib/engine.js';
import { bus, dbMessage, store } from '../lib/store.js';
import { hrefFor } from '../nav.js';
import {
  activeResearch,
  approachable,
  breakdownOf,
  optOutItem,
  purgeExpired,
  researchById,
  researchCsv,
  saveCsv,
  setResearchStatus,
  watchItems,
} from '../services/research.js';
import { badge, card, confirmButton, emptyState, loading, pageHead } from '../ui/parts.js';

const STATUS_TONES = {
  queued: '',
  running: 'accent',
  paused: 'warning',
  done: 'success',
  failed: 'danger',
  cancelled: '',
};
const LOCATION = {
  quote: 'Local no trecho',
  query: 'Local só pela região da busca (conferir)',
  none: 'Sem local',
};

/** Dia no fuso deste computador (os horários são gravados em UTC). */
const localDay = (iso) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? 'sem data' : formatDate(d.toLocaleDateString('sv-SE'));
};

export function mount(root, route) {
  const s = {
    route,
    items: [],
    loaded: false,
    error: '',
    notice: null,
    stop: null,
    filter: 'all',
    exported: '',
  };

  const subscribe = () => {
    s.stop?.();
    s.stop = null;
    s.items = [];
    s.loaded = false;
    s.error = '';
    if (!s.route.param || !store.db) return;
    s.stop = () => {}; // marca a assinatura antes da primeira resposta
    s.stop = watchItems(
      s.route.param,
      (docs) => {
        s.items = docs;
        s.loaded = true;
        render();
      },
      (state, message) => {
        if (state === 'error') {
          s.error = message;
          s.loaded = true;
          render();
        }
      },
    );
  };

  const render = () => {
    if (!store.db) {
      root.replaceChildren(
        pageHead({ title: 'Pesquisas de pessoas' }),
        h('div', { class: 'box warn' }, 'Abra o app pelo claude.ai para ver as pesquisas.'),
      );
      return;
    }
    // O banco pode ficar pronto depois que a tela abriu: assina os achados nessa hora.
    if (!s.stop && s.route.param) subscribe();
    if (!store.research.ready) {
      root.replaceChildren(pageHead({ title: 'Pesquisas de pessoas' }), loading());
      return;
    }
    replaceKeepingFocus(root, ...(s.route.param ? detail(s, render) : list()).filter(Boolean));
  };

  const offs = [bus.on('research', render), bus.on('strategy', render)];
  subscribe();
  render();
  return {
    update(next) {
      const changed = next.param !== s.route.param;
      s.route = next;
      if (changed) {
        s.notice = null;
        s.exported = '';
        subscribe();
      }
      render();
    },
    destroy: () => {
      s.stop?.();
      offs.forEach((off) => off());
    },
  };
}

function list() {
  const all = store.research.list;
  return [
    pageHead({
      back: ['#copiloto', 'Copiloto'],
      title: 'Pesquisas de pessoas',
      sub: 'Profissionais e organizações achados pelo Claude Code, com a fonte e o trecho de cada um. Para começar, peça no Copiloto: "Encontre 50 psicólogos em Curitiba para apresentar a Blummy".',
      actions: [
        h(
          'a',
          { class: 'btn accent small', href: '#copiloto' },
          icon('sparkle', 14),
          'Pedir no Copiloto',
        ),
      ],
    }),
    all.length
      ? card(
          'Pesquisas',
          { desc: plural(all.length, 'pesquisa', 'pesquisas') },
          h(
            'ul',
            { class: 'rows' },
            all.map((r) =>
              h(
                'li',
                {},
                h(
                  'a',
                  { class: 'row-link', href: hrefFor('pessoas', r.id) },
                  h(
                    'span',
                    { class: 'stack-tight' },
                    h('strong', {}, `${r.requestedCount} ${r.audience}`),
                    h(
                      'span',
                      { class: 'small muted' },
                      `${r.objective} · ${formatWhen(r.createdAt)}`,
                    ),
                  ),
                  h(
                    'span',
                    { class: 'row-end' },
                    badge(RESEARCH_STATUS_LABELS[r.status], STATUS_TONES[r.status]),
                    h('span', { class: 'small num' }, `${r.foundCount} de ${r.requestedCount}`),
                  ),
                ),
              ),
            ),
          ),
        )
      : emptyState(
          'Nenhuma pesquisa ainda',
          'Peça ao Copiloto uma lista de profissionais ou clínicas de uma área e região.',
          h('a', { class: 'btn small', href: '#copiloto' }, 'Ir para o Copiloto'),
        ),
  ];
}

function detail(s, render) {
  const r = researchById(s.route.param);
  if (!r)
    return [
      pageHead({ back: ['#pessoas', 'Pesquisas de pessoas'], title: 'Pesquisa não encontrada' }),
      emptyState(
        'Esta pesquisa não existe mais.',
        '',
        h('a', { class: 'btn small', href: '#pessoas' }, 'Ver as pesquisas'),
      ),
    ];
  const running = activeResearch.researchId === r.id;
  const now = Date.now();
  const items = s.items;
  const live = items.filter((i) => !i.optedOut);
  const expired = items.filter((i) => Date.parse(i.retentionUntil) < now);
  const breakdown = breakdownOf(items);
  const without = regionsWithout(breakdown, r.criteria.ufs);
  const pending = r.plan.queries.filter((q) => q.status === 'pending');

  const act = async (fn) => {
    try {
      await fn();
      s.notice = null;
    } catch (error) {
      s.notice = h(
        'div',
        { class: 'box warn', role: 'alert' },
        error?.code ? dbMessage(error) : error.message,
      );
    }
    render();
  };

  const actions = [];
  if (r.status === 'queued' || r.status === 'running')
    actions.push(
      h(
        'button',
        {
          class: 'btn small',
          type: 'button',
          name: 'pausa-retomada',
          onclick: () => act(() => setResearchStatus(r, 'pause')),
        },
        'Pausar',
      ),
    );
  if (r.status === 'paused' || r.status === 'failed')
    actions.push(
      h(
        'button',
        {
          class: 'btn small accent',
          type: 'button',
          name: 'pausa-retomada',
          onclick: () => act(() => setResearchStatus(r, 'resume')),
        },
        'Retomar',
      ),
    );
  if (!['done', 'failed', 'cancelled'].includes(r.status))
    actions.push(
      confirmButton('Cancelar', {
        confirm: 'Cancelar a pesquisa? O que já foi achado fica.',
        yes: 'Cancelar pesquisa',
        onYes: () => act(() => setResearchStatus(r, 'cancel')),
      }),
    );
  if (live.length)
    actions.push(
      h(
        'button',
        {
          class: 'btn small',
          type: 'button',
          onclick: () =>
            act(async () => {
              const csv = researchCsv(items, {
                audience: RESEARCH_AUDIENCE_LABELS,
                segment: RESEARCH_SEGMENT_LABELS,
              });
              const path = await saveCsv(r, csv);
              if (path) s.exported = path;
              else downloadCsv(r, csv);
            }),
        },
        'Exportar CSV',
      ),
    );
  if (r.threadId)
    actions.push(
      h('a', { class: 'btn ghost small', href: hrefFor('copiloto', r.threadId) }, 'Ver a conversa'),
    );

  const status = [badge(RESEARCH_STATUS_LABELS[r.status], STATUS_TONES[r.status])];
  if (r.isDemo) status.push(badge('DEMO', 'demo'));
  const progress = r.progress;
  const discarded = Object.entries(progress.discarded || {}).filter(([, n]) => n > 0);

  return [
    pageHead({
      back: ['#pessoas', 'Pesquisas de pessoas'],
      title: `${r.requestedCount} ${r.audience}`,
      sub: `${r.objective} · perfil ${r.profileName} · pedido em ${formatWhen(r.createdAt)}`,
      badges: status,
      actions,
    }),
    s.notice,
    s.exported
      ? h(
          'div',
          { class: 'box ok', role: 'status' },
          `CSV salvo em ${s.exported}. `,
          engine.desktop?.shell
            ? h(
                'button',
                {
                  class: 'linkish',
                  type: 'button',
                  onclick: () => engine.desktop.shell.showItemInFolder(s.exported).catch(() => {}),
                },
                'Mostrar na pasta',
              )
            : null,
        )
      : null,
    s.error ? h('div', { class: 'box warn', role: 'alert' }, s.error) : null,
    card(
      'Andamento',
      {
        desc: running
          ? 'O Claude Code está fazendo um lote de buscas agora.'
          : r.status === 'queued'
            ? engine.status === 'ready'
              ? 'Na fila: o próximo lote começa quando o Claude Code estiver livre.'
              : 'Na fila: o Claude Code não está pronto neste computador (veja o aviso no topo).'
            : r.stopReason
              ? RESEARCH_STOP_LABELS[r.stopReason]
              : '',
      },
      h(
        'div',
        { class: 'stats' },
        stat('Achados', `${r.foundCount} de ${r.requestedCount}`),
        stat('Buscas', `${progress.creditsUsed} de até ${r.creditCap}`),
        stat('Lotes', String(progress.batches)),
        stat('Pessoas / organizações', `${progress.people} / ${progress.organizations}`),
      ),
      progress.lastError
        ? h('div', { class: 'box warn' }, `Último erro: ${progress.lastError}`)
        : null,
      discarded.length
        ? h(
            'p',
            { class: 'small muted' },
            'Ficaram de fora: ',
            discarded.map(([k, n]) => `${n} ${RESEARCH_DISCARD_LABELS[k] || k}`).join('; '),
            '.',
          )
        : null,
      pending.length && !['done', 'cancelled'].includes(r.status)
        ? h(
            'p',
            { class: 'small muted' },
            `Próximas buscas: ${pending
              .slice(0, 4)
              .map((q) => q.query)
              .join(' · ')}${pending.length > 4 ? ` e mais ${pending.length - 4}` : ''}.`,
          )
        : null,
      h(
        'p',
        { class: 'small muted' },
        'Para mudar no meio, peça na conversa: "agora priorize SP e MG", "mais 50", "só no Paraná" ou "pare a pesquisa".',
      ),
    ),
    r.criteria.assumptions.length || r.revisions.length
      ? card(
          'Premissas e mudanças',
          {},
          r.criteria.assumptions.length
            ? h(
                'ul',
                { class: 'bullets small' },
                r.criteria.assumptions.map((a) => h('li', {}, a)),
              )
            : null,
          r.revisions.length
            ? h(
                'ul',
                { class: 'bullets small' },
                r.revisions.map((v) => h('li', {}, `${formatWhen(v.at)}: ${v.change}`)),
              )
            : null,
        )
      : null,
    breakdown.total
      ? card(
          'Distribuição',
          { desc: 'Só o que está guardado, sem quem pediu opt-out. Nada é estimado.' },
          h(
            'div',
            { class: 'grid-3' },
            h(
              'div',
              {},
              h('h3', { class: 'small' }, 'Regiões'),
              h(
                'ul',
                { class: 'bullets small' },
                breakdown.regions.map((g) =>
                  h(
                    'li',
                    {},
                    `${g.label}: ${g.count}`,
                    g.ufs.length ? ` (${g.ufs.map((u) => `${u.uf} ${u.count}`).join(', ')})` : '',
                  ),
                ),
              ),
              without.length
                ? h('p', { class: 'small muted' }, `Sem achados: ${without.join(', ')}.`)
                : null,
              breakdown.locationFromQueryOnly
                ? h(
                    'p',
                    { class: 'small muted' },
                    `${breakdown.locationFromQueryOnly} com o local só pela região da busca.`,
                  )
                : null,
            ),
            h(
              'div',
              {},
              h('h3', { class: 'small' }, 'Segmentos'),
              h(
                'ul',
                { class: 'bullets small' },
                breakdown.segments.map((g) => h('li', {}, `${g.label}: ${g.count}`)),
              ),
            ),
            h(
              'div',
              {},
              h('h3', { class: 'small' }, `Papel para ${r.profileName}`),
              h(
                'ul',
                { class: 'bullets small' },
                breakdown.roles.map((g) => h('li', {}, `${g.label}: ${g.count}`)),
              ),
            ),
          ),
        )
      : null,
    itemsCard(s, r, items, expired, act),
  ];
}

function itemsCard(s, r, items, expired, act) {
  if (!s.loaded) return card('Achados', {}, loading());
  if (!items.length)
    return card(
      'Achados',
      {},
      emptyState(
        'Nada achado ainda',
        r.status === 'queued' || r.status === 'running'
          ? 'Os achados aparecem aqui a cada lote.'
          : '',
      ),
    );
  const filters = [
    ['all', 'Todos'],
    ['approachable', 'Abordáveis'],
    ['review', 'Só para revisão'],
    ['opted', 'Opt-out'],
  ];
  const now = Date.now();
  const shown = items.filter((i) =>
    s.filter === 'approachable'
      ? approachable(i, now)
      : s.filter === 'review'
        ? !i.optedOut && !approachable(i, now)
        : s.filter === 'opted'
          ? i.optedOut
          : true,
  );
  return card(
    'Achados',
    {
      desc: 'Cada um com a fonte e o trecho em que aparece (conferido letra por letra no que o Claude Code recebeu). Abordável = coberto pela LIA em vigor, sem opt-out e dentro do prazo; qualquer contato passa pela sua aprovação.',
      actions: expired.length
        ? [
            confirmButton(`Apagar ${plural(expired.length, 'vencido', 'vencidos')}`, {
              confirm: `Apagar ${plural(expired.length, 'achado', 'achados')} com prazo vencido? Não dá para desfazer.`,
              yes: 'Apagar',
              onYes: () => act(() => purgeExpired(r, items)),
            }),
          ]
        : [],
    },
    h(
      'div',
      { class: 'copilot-filter', role: 'group', 'aria-label': 'Filtrar achados' },
      filters.map(([value, label]) =>
        h(
          'button',
          {
            type: 'button',
            class: 'btn ghost small',
            'aria-pressed': s.filter === value ? 'true' : 'false',
            onclick: () => {
              s.filter = value;
              act(async () => {});
            },
          },
          label,
        ),
      ),
    ),
    shown.length
      ? h(
          'ul',
          { class: 'people' },
          shown.map((i) => itemView(r, i, act, now)),
        )
      : h('p', { class: 'small muted' }, 'Nenhum achado neste filtro.'),
  );
}

function itemView(r, i, act, now) {
  const person = i.kind === 'person';
  const expired = Date.parse(i.retentionUntil) < now;
  const badges = [
    badge(person ? 'Pessoa' : 'Organização'),
    badge(RESEARCH_AUDIENCE_LABELS[i.audienceRole] || 'A conferir', 'accent'),
  ];
  if (i.optedOut) badges.push(badge('opt-out', 'danger'));
  else if (expired) badges.push(badge('prazo vencido', 'warning'));
  else if (approachable(i, now)) badges.push(badge('abordável com aprovação', 'success'));
  else badges.push(badge(person ? 'sem LIA que cubra: só revisão' : 'só revisão', 'warning'));
  return h(
    'li',
    { class: 'person' },
    h(
      'div',
      { class: 'person-head' },
      h('strong', {}, i.name),
      h('span', { class: 'head-badges' }, badges),
    ),
    h(
      'p',
      { class: 'small' },
      [i.profession, i.roleTitle, i.organization].filter(Boolean).join(' · ') ||
        RESEARCH_SEGMENT_LABELS[i.segment],
      i.city || i.uf ? ` · ${[i.city, i.uf].filter(Boolean).join('/')}` : '',
    ),
    h('p', { class: 'small muted' }, i.fitReason, ` ${LOCATION[i.locationBasis] || ''}.`),
    !i.optedOut && (i.publicEmail || i.publicPhone || i.website)
      ? h(
          'p',
          { class: 'small' },
          [
            i.publicEmail ? `E-mail público: ${i.publicEmail}` : '',
            i.publicPhone ? `Telefone público: ${i.publicPhone}` : '',
          ]
            .filter(Boolean)
            .join(' · '),
          i.website ? [' ', link(i.website, 'site')] : null,
        )
      : null,
    h(
      'blockquote',
      { class: 'quote small' },
      `"${i.sourceQuote}" `,
      link(i.sourceUrl, i.sourceHost || 'fonte'),
      ` · visto em ${localDay(i.verifiedAt)}`,
    ),
    h(
      'p',
      { class: 'small muted' },
      `${i.legalBasis || ''} Guardado até ${localDay(i.retentionUntil)}.`,
    ),
    i.optedOut
      ? h(
          'p',
          { class: 'small muted' },
          `Opt-out registrado em ${formatWhen(i.optedOutAt)}: fica fora de novas pesquisas e da exportação.`,
        )
      : h(
          'div',
          { class: 'actions-row' },
          confirmButton('Registrar opt-out', {
            confirm:
              'Registrar que pediu para não ser contatado? Vale na hora e para novas pesquisas.',
            yes: 'Registrar opt-out',
            quiet: true,
            onYes: () => act(() => optOutItem(r, i)),
          }),
        ),
  );
}

function stat(label, value) {
  return h(
    'div',
    { class: 'stat' },
    h('span', { class: 'small muted' }, label),
    h('strong', { class: 'num' }, value),
  );
}

/** Sem o app instalado (navegador): baixa o arquivo pelo próprio navegador. */
function downloadCsv(r, csv) {
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const a = h('a', {
    href: URL.createObjectURL(blob),
    download: `pesquisa-${r.id.slice(0, 8)}.csv`,
  });
  document.body.append(a);
  a.click();
  setTimeout(() => {
    URL.revokeObjectURL(a.href);
    a.remove();
  }, 1000);
}
