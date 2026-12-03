// Descobrir (fatia A2): nova pesquisa, oportunidades, radar de sinais, pesquisas, empresas
// encontradas e monitoramentos. Mesmas seções e textos do Prospector (apps/web/.../descoberta),
// com o Claude Code no lugar do Tavily e do Ollama.
// Rotas: #descobrir, #descobrir-empresas, #descobrir-monitoramentos, #pesquisa-<id>, #encontrada-<id>.
import {
  ANALYSIS_CONFIDENCE_LABELS,
  DISCOVERY_DEPTH_LIMITS,
  DISCOVERY_MAX_QUANTITY,
  DISCOVERY_REQUEST_MAX,
  DISCOVERY_STAGE_LABELS,
  MONITOR_FREQUENCY_LABELS,
  MONITOR_STATUS_LABELS,
  PRIORITY_BAND_LABELS,
  PROSPECT_SOURCE_RELATION_LABELS,
  PROSPECT_STATUS_LABELS,
  SERVICE_HINT_LABELS,
  SIGNAL_RECENCY_LABELS,
  SIGNAL_RELEVANCE_LABELS,
  SIGNAL_TYPE_LABELS,
  SIGNAL_VERIFICATION_LABELS,
  SignalType,
  TRIAGE_DIMENSION_LABELS,
  UF,
  formatCnpj,
  formatPartialDate,
} from '../vendor/dominio.js';
import {
  $,
  formatDate,
  formatDuration,
  formatWhen,
  h,
  icon,
  link,
  plural,
  todayLocal,
} from '../lib/dom.js';
import { canRun, engine } from '../lib/engine.js';
import { bus, dbMessage, store } from '../lib/store.js';
import { hrefFor } from '../nav.js';
import {
  FAILURE_MESSAGES,
  activeDiscovery,
  analyzeProspect,
  cancelDiscovery,
  decideProspect,
  opportunities,
  prospectById,
  radarSignals,
  runById,
  runMonitorNow,
  saveMonitor,
  setMonitorStatus,
  sortProspects,
  sourceOf,
  startDiscovery,
} from '../services/discovery.js';
import { discoveryIcps, icpName, offerById, offerName } from '../services/strategy.js';

const EXAMPLES = [
  'Clínicas odontológicas em Ribeirão Preto que abriram unidade nova',
  'Restaurantes em Curitiba que lançaram marca ou cardápio novo',
  'Escritórios de arquitetura em Belo Horizonte com vagas de marketing',
  'Lojas de móveis planejados no interior de São Paulo que inauguraram loja',
];

const DEPTH_OPTIONS = [
  ['', 'Automática (usa a Padrão)'],
  ['quick', `Rápida (até ${DISCOVERY_DEPTH_LIMITS.quick.maxSearches} buscas)`],
  ['standard', `Padrão (até ${DISCOVERY_DEPTH_LIMITS.standard.maxSearches})`],
  ['deep', `Aprofundada (até ${DISCOVERY_DEPTH_LIMITS.deep.maxSearches})`],
];

const TRIGGER_LABELS = {
  user: 'Você',
  schedule: 'Monitoramento',
  catch_up: 'Monitoramento (recuperação)',
};

const RUN_STATUS = {
  running: ['Pesquisando', 'accent'],
  completed: ['Concluída', 'success'],
  failed: ['Falhou', 'danger'],
  cancelled: ['Cancelada', ''],
};

const LOG_LABELS = {
  search: 'Busca',
  fetch: 'Abrindo',
  ok: 'Lida',
  fail: 'Não abriu',
  text: 'Claude',
  info: '',
};

const PRIORITY_TONE = { high: 'success', medium: 'accent', low: '', insufficient: 'warning' };
const PRIORITY_NOTE =
  'Prioridade é a triagem por regras com as fontes encontradas, não chance de fechar.';

const card = (title, count, body, more) =>
  h(
    'section',
    { class: 'card' },
    h(
      'header',
      {},
      h('h2', {}, title, count != null ? h('span', { class: 'count num' }, String(count)) : null),
      more || null,
    ),
    body,
  );

const emptyState = (title, text, action) =>
  h(
    'div',
    { class: 'empty-state' },
    h('strong', {}, title),
    text ? h('span', {}, text) : null,
    action || null,
  );

const priorityBadge = (p) =>
  h(
    'span',
    { class: `badge ${PRIORITY_TONE[p.priority] || ''}` },
    PRIORITY_BAND_LABELS[p.priority],
  );

const runBadge = (run) => {
  const [label, tone] = RUN_STATUS[run.status] || [run.status, ''];
  return h('span', { class: `badge ${tone}` }, label);
};

const place = (p) => [p.city, p.uf].filter(Boolean).join('/');

function facts(p) {
  const site = p.websiteUrl
    ? h(
        'span',
        {},
        link(p.websiteUrl, p.domain || p.websiteUrl),
        p.siteVerified ? ' (site conferido)' : ' (site não conferido)',
      )
    : h('span', {}, 'Site oficial não encontrado');
  return h(
    'p',
    { class: 'small muted d-facts' },
    [p.segment, place(p)].filter(Boolean).map((t) => h('span', {}, t)),
    site,
  );
}

function signalItem(signal, prospect, { compact = false } = {}) {
  const source = sourceOf(prospect, signal);
  const date = signal.eventDate ? formatPartialDate(signal.eventDate) : 'sem data na fonte';
  return h(
    'div',
    { class: 'd-signal' },
    h(
      'div',
      { class: 'd-badges' },
      h('span', { class: 'tag' }, SIGNAL_TYPE_LABELS[signal.type]),
      h(
        'span',
        { class: `badge ${signal.verification === 'confirmed' ? 'success' : 'warning'}` },
        SIGNAL_VERIFICATION_LABELS[signal.verification],
      ),
      h('span', { class: 'badge' }, SIGNAL_RECENCY_LABELS[signal.recency]),
      h('span', { class: 'small muted' }, date),
    ),
    h('p', {}, signal.summary),
    h('blockquote', {}, `“${signal.quote}”`),
    h(
      'p',
      { class: 'source' },
      source ? link(source.url, source.host) : null,
      source ? h('span', {}, PROSPECT_SOURCE_RELATION_LABELS[source.relation]) : null,
      source
        ? h(
            'span',
            { class: `check ${source.check}` },
            source.check === 'opened' ? 'página aberta' : 'vista na busca',
          )
        : null,
      h('span', {}, signal.quoteLiteral ? 'trecho conferido' : 'trecho lido pelo Claude'),
      signal.publishedAt ? h('span', {}, `publicado em ${formatDate(signal.publishedAt)}`) : null,
    ),
    signal.eventDateDropped
      ? h(
          'p',
          { class: 'small d-warn' },
          'A data que o Claude informou não está no trecho e foi descartada: confira a data na fonte.',
        )
      : null,
    compact
      ? null
      : h(
          'p',
          { class: 'small muted' },
          `${SIGNAL_RELEVANCE_LABELS[signal.relevance]} · confiança no sinal: ${Math.round(signal.confidence * 100)}%`,
          signal.relatedService ? ` · ${SERVICE_HINT_LABELS[signal.relatedService]}` : '',
          signal.rationale ? ` · ${signal.rationale}` : '',
        ),
  );
}

function reasonLine(reason, prospect) {
  const hosts = (reason.sourceIds || [])
    .map((id) => prospect.sources?.find((s) => s.id === id)?.host)
    .filter(Boolean);
  return h(
    'li',
    {},
    reason.text,
    h(
      'span',
      { class: 'muted' },
      hosts.length ? ` · Fonte: ${[...new Set(hosts)].join(', ')}` : ' (critério do Prospector)',
    ),
  );
}

/** Dia local de um instante (o banco guarda em UTC: à noite, o dia UTC já é o seguinte). */
const localDay = (iso) => (iso ? formatDate(todayLocal(new Date(iso))) : 'sem data');

/** "a", "a e b", "a, b e c". */
const joinList = (items) =>
  items.length > 1 ? `${items.slice(0, -1).join(', ')} e ${items.at(-1)}` : items[0] || '';

const strongest = (p) => (p.signals || []).slice().sort((a, b) => b.confidence - a.confidence);

export function mount(root, route) {
  const s = {
    route,
    ignoring: null,
    busy: new Set(),
    error: '',
    filters: { status: '', priority: '', signal: '' },
    monitorDraft: null,
    showArchived: false,
  };
  let dynamic = null;
  let formError = null;
  let lastRunPaint = 0;

  // ---------------------------------------------------------------------------
  // Ações
  // ---------------------------------------------------------------------------
  async function act(key, fn) {
    if (s.busy.has(key)) return;
    s.busy.add(key);
    refresh();
    try {
      await fn();
    } catch (error) {
      bus.emit('notice', error?.code ? dbMessage(error) : error.message);
    } finally {
      s.busy.delete(key);
      refresh();
    }
  }

  const analyze = (p) =>
    act(`analyze-${p.id}`, async () => {
      const { companyId, started } = await analyzeProspect(p);
      if (!started)
        bus.emit(
          'notice',
          'Empresa levada para Empresas. O motor está ocupado ou indisponível: investigue de lá quando ele estiver livre.',
        );
      location.hash = hrefFor('empresa', companyId);
    });

  function prospectActions(p) {
    if (p.status === 'investigating')
      return [
        p.companyId
          ? h('a', { class: 'btn small', href: hrefFor('empresa', p.companyId) }, 'Ver análise')
          : null,
      ];
    if (p.status === 'dismissed')
      return [
        h(
          'button',
          {
            class: 'btn ghost small',
            type: 'button',
            disabled: s.busy.has(`new-${p.id}`),
            onclick: () => act(`new-${p.id}`, () => decideProspect(p, 'new')),
          },
          'Voltar para a lista',
        ),
      ];
    if (s.ignoring === p.id) {
      const input = h('input', {
        type: 'text',
        maxlength: 200,
        placeholder: 'Ex.: fora do perfil, já é cliente',
        'aria-label': 'Motivo (opcional)',
      });
      queueMicrotask(() => input.focus());
      return [
        h('label', { class: 'field d-reason' }, h('span', {}, 'Motivo (opcional)'), input),
        h(
          'button',
          {
            class: 'btn danger small',
            type: 'button',
            onclick: () =>
              act(`dismiss-${p.id}`, async () => {
                await decideProspect(p, 'dismissed', input.value);
                s.ignoring = null;
              }),
          },
          'Ignorar esta empresa',
        ),
        h(
          'button',
          {
            class: 'btn ghost small',
            type: 'button',
            onclick: () => {
              s.ignoring = null;
              refresh();
            },
          },
          'Cancelar',
        ),
      ];
    }
    return [
      h(
        'button',
        {
          class: 'btn accent small',
          type: 'button',
          disabled: s.busy.has(`analyze-${p.id}`),
          onclick: () => analyze(p),
        },
        'Analisar empresa',
      ),
      p.status === 'saved'
        ? h('button', { class: 'btn ghost small', type: 'button', disabled: true }, 'Salva')
        : h(
            'button',
            {
              class: 'btn ghost small',
              type: 'button',
              disabled: s.busy.has(`save-${p.id}`),
              onclick: () => act(`save-${p.id}`, () => decideProspect(p, 'saved')),
            },
            'Salvar para depois',
          ),
      h(
        'button',
        {
          class: 'btn ghost small',
          type: 'button',
          onclick: () => {
            s.ignoring = p.id;
            refresh();
          },
        },
        'Ignorar',
      ),
    ];
  }

  function prospectCard(p, { isNew = false } = {}) {
    const a = p.assessment;
    const signals = strongest(p).slice(0, 2);
    return h(
      'article',
      { class: 'd-prospect' },
      h(
        'div',
        { class: 'd-title' },
        h('a', { href: hrefFor('encontrada', p.id) }, h('strong', {}, p.displayName)),
        p.isDemo ? h('span', { class: 'badge demo' }, 'DEMO') : null,
        isNew ? h('span', { class: 'badge accent' }, 'Nova nesta pesquisa') : null,
        p.status !== 'new' ? h('span', { class: 'badge' }, PROSPECT_STATUS_LABELS[p.status]) : null,
      ),
      facts(p),
      h(
        'div',
        { class: 'd-badges' },
        priorityBadge(p),
        p.priorityScore != null
          ? h('span', { class: 'small muted num' }, `${p.priorityScore} pontos`)
          : null,
        h(
          'span',
          { class: 'small muted' },
          `Confiança da triagem: ${ANALYSIS_CONFIDENCE_LABELS[p.confidence].replace('Confiança ', '')}`,
        ),
      ),
      a?.reasons?.length
        ? h(
            'ul',
            { class: 'd-reasons small' },
            a.reasons.slice(0, 3).map((r) => reasonLine(r, p)),
          )
        : null,
      signals.map((sg) => signalItem(sg, p, { compact: true })),
      a?.missing?.length
        ? h('p', { class: 'small muted' }, `Falta saber: ${a.missing.slice(0, 2).join(' ')}`)
        : null,
      h('div', { class: 'd-actions' }, prospectActions(p)),
    );
  }

  function runRow(run) {
    const counts =
      run.status === 'completed'
        ? `${plural(run.progress?.prospects || 0, 'empresa', 'empresas')} · ${run.progress?.newProspects || 0} nova(s)`
        : '';
    return h(
      'li',
      { class: 'row-item' },
      h(
        'span',
        { class: 'main' },
        h('a', { class: 'title', href: hrefFor('pesquisa', run.id) }, run.request.slice(0, 120)),
        h(
          'span',
          { class: 'sub' },
          [TRIGGER_LABELS[run.trigger] || 'Você', formatWhen(run.createdAt), counts]
            .filter(Boolean)
            .join(' · '),
        ),
      ),
      run.partial && run.status !== 'cancelled'
        ? h('span', { class: 'badge warning' }, 'Parcial')
        : null,
      runBadge(run),
    );
  }

  // ---------------------------------------------------------------------------
  // Andamento ao vivo
  // ---------------------------------------------------------------------------
  function runPanel(run) {
    return h(
      'section',
      { class: 'run', 'aria-label': 'Pesquisa em andamento' },
      h(
        'div',
        { class: 'row' },
        h('span', { class: 'spinner', 'aria-hidden': 'true' }),
        h('h2', {}, DISCOVERY_STAGE_LABELS[run.stage || 'searching']),
        h('span', { id: 'run-stats', class: 'muted small num' }),
        h(
          'button',
          { class: 'btn ghost small', type: 'button', onclick: cancelDiscovery },
          'Cancelar pesquisa',
        ),
      ),
      h(
        'p',
        { class: 'small muted' },
        'Você pode sair desta tela: a pesquisa continua enquanto o app estiver aberto.',
      ),
      h('ol', { id: 'run-log', 'aria-live': 'polite' }),
    );
  }

  function paintRun() {
    const run = engine.run;
    const stats = $('#run-stats', root);
    const ol = $('#run-log', root);
    if (!run || run.task !== 'descoberta' || !stats || !ol) return;
    const opened = run.pages.filter((p) => p.ok).length;
    stats.textContent = `${formatDuration(Date.now() - run.startedAt) || '0 s'} · ${run.searches.length} busca(s) · ${opened} página(s) lida(s)`;
    if (ol.childElementCount === run.log.length && run.log.length < 200) return;
    const atBottom = ol.scrollTop + ol.clientHeight >= ol.scrollHeight - 8;
    ol.replaceChildren(
      ...run.log.map((item) =>
        h(
          'li',
          {},
          h(
            'span',
            { class: 'muted num' },
            `${item.time}${LOG_LABELS[item.kind] ? ` · ${LOG_LABELS[item.kind]}` : ''}`,
          ),
          /^https:\/\//.test(item.text) ? link(item.text) : h('span', {}, item.text),
        ),
      ),
    );
    if (atBottom) ol.scrollTop = ol.scrollHeight;
  }

  // ---------------------------------------------------------------------------
  // Telas
  // ---------------------------------------------------------------------------
  const engineHint = () => {
    if (engine.run && engine.run.task !== 'descoberta')
      return 'O Claude Code está fazendo outra tarefa agora. A pesquisa pode começar quando ela terminar.';
    if (!canRun() && !engine.run)
      return engine.status === 'not-desktop'
        ? 'Para pesquisar, abra o app instalado: ele roda o Claude Code do seu computador.'
        : 'O Claude Code não está pronto. Veja Configurações > Motor.';
    return '';
  };

  function searchForm() {
    const request = h('textarea', {
      id: 'd-request',
      maxlength: DISCOVERY_REQUEST_MAX,
      required: true,
      rows: 3,
      placeholder: 'Ex.: Escolas de idiomas em Feira de Santana que abriram unidade nova',
    });
    const city = h('input', { type: 'text', maxlength: 80, id: 'd-city' });
    const uf = h(
      'select',
      { id: 'd-uf' },
      h('option', { value: '' }, 'Qualquer'),
      UF.options.map((u) => h('option', { value: u }, u)),
    );
    const quantity = h('input', {
      type: 'number',
      min: 1,
      max: DISCOVERY_MAX_QUANTITY,
      id: 'd-quantity',
      inputmode: 'numeric',
    });
    const depth = h(
      'select',
      { id: 'd-depth' },
      DEPTH_OPTIONS.map(([v, label]) => h('option', { value: v }, label)),
    );
    const icps = discoveryIcps();
    const icp = h(
      'select',
      { id: 'd-icp' },
      icps.length
        ? [
            h('option', { value: '' }, `Automático (${icpName(icps[0])})`),
            icps.map((p) =>
              h('option', { value: p.id }, `${icpName(p)} · ${offerName(offerById(p.offerId))}`),
            ),
          ]
        : h('option', { value: '' }, 'Nenhum ICP ativo'),
    );
    const signalBoxes = SignalType.options.map((t) =>
      h(
        'label',
        { class: 'd-check' },
        h('input', { type: 'checkbox', value: t, name: 'd-signal' }),
        SIGNAL_TYPE_LABELS[t],
      ),
    );
    formError = h('div', { class: 'box bad', role: 'alert', hidden: true });
    const submit = h(
      'button',
      { class: 'btn accent', type: 'submit', id: 'd-submit' },
      icon('search', 16),
      'Pesquisar',
    );
    const form = h(
      'form',
      {
        class: 'form',
        onsubmit: async (event) => {
          event.preventDefault();
          formError.hidden = true;
          submit.disabled = true;
          submit.lastChild.textContent = 'Criando a pesquisa…';
          try {
            const runId = await startDiscovery({
              request: request.value,
              options: {
                city: city.value,
                uf: uf.value || null,
                quantity: quantity.value ? Number(quantity.value) : null,
                depth: depth.value || null,
                icpId: icp.value || null,
                signals: signalBoxes
                  .map((l) => l.firstChild)
                  .filter((c) => c.checked)
                  .map((c) => c.value),
              },
            });
            location.hash = hrefFor('pesquisa', runId);
          } catch (error) {
            formError.textContent = error?.code ? dbMessage(error) : error.message;
            formError.hidden = false;
          } finally {
            submit.lastChild.textContent = 'Pesquisar';
            refresh();
          }
        },
      },
      h(
        'label',
        { class: 'field' },
        h('span', {}, 'O que você quer encontrar?'),
        request,
        h(
          'span',
          { class: 'hint' },
          'Em português, como você falaria: o tipo de empresa, o lugar e o momento que interessa.',
        ),
      ),
      h(
        'div',
        { class: 'd-examples' },
        h('span', { class: 'small muted' }, 'Exemplos:'),
        EXAMPLES.map((text) =>
          h(
            'button',
            {
              class: 'chip',
              type: 'button',
              onclick: () => {
                request.value = text;
                request.focus();
              },
            },
            text,
          ),
        ),
      ),
      h(
        'details',
        {},
        h('summary', {}, 'Filtros opcionais'),
        h(
          'div',
          { class: 'd-filters' },
          h('label', { class: 'field' }, h('span', {}, 'Cidade'), city),
          h('label', { class: 'field' }, h('span', {}, 'Estado'), uf),
          h(
            'label',
            { class: 'field' },
            h('span', {}, 'Quantas empresas'),
            quantity,
            h('span', { class: 'hint' }, 'Limitada pela profundidade (15, 25 ou 40).'),
          ),
          h('label', { class: 'field' }, h('span', {}, 'Profundidade'), depth),
          h(
            'label',
            { class: 'field' },
            h('span', {}, 'Cliente ideal (ICP)'),
            icp,
            h(
              'span',
              { class: 'hint' },
              icps.length
                ? 'A triagem usa as regiões, o porte e as exclusões do ICP, e os pesos do modelo de score da oferta.'
                : 'Sem ICP ativo, a triagem não compara com o seu cliente ideal (Configurações › Estratégia).',
            ),
          ),
        ),
        h(
          'fieldset',
          { class: 'd-signals' },
          h('legend', { class: 'small' }, 'Sinais que importam'),
          signalBoxes,
        ),
      ),
      formError,
      h(
        'div',
        { class: 'actions' },
        submit,
        h('span', { class: 'small muted', id: 'd-engine-hint' }),
      ),
      h(
        'p',
        { class: 'small muted' },
        'Uma pesquisa leva alguns minutos e conta no limite da sua assinatura do Claude. Nada é inventado para preencher a lista: empresa sem fonte conferida não entra.',
      ),
    );
    return form;
  }

  function homeDynamic() {
    const kids = [];
    const active = activeDiscovery.runId ? runById(activeDiscovery.runId) : null;
    if (active)
      kids.push(
        card(
          'Pesquisando agora',
          null,
          h(
            'div',
            { class: 'row-item' },
            h('span', { class: 'spinner', 'aria-hidden': 'true' }),
            h(
              'span',
              { class: 'main' },
              h('span', { class: 'title' }, active.request.slice(0, 120)),
              h(
                'span',
                { class: 'sub num' },
                engine.run
                  ? `${engine.run.searches.length} busca(s) · ${engine.run.pages.filter((p) => p.ok).length} página(s) lida(s)`
                  : '',
              ),
            ),
            h(
              'a',
              { class: 'btn ghost small', href: hrefFor('pesquisa', active.id) },
              'Acompanhar',
            ),
          ),
        ),
      );
    const opps = opportunities();
    const radar = radarSignals(8);
    kids.push(
      h(
        'div',
        { class: 'grid-2' },
        card(
          'Oportunidades',
          opps.length,
          opps.length
            ? h(
                'ul',
                { class: 'rows' },
                opps
                  .slice(0, 6)
                  .map((p) =>
                    h(
                      'li',
                      { class: 'row-item' },
                      h(
                        'span',
                        { class: 'main' },
                        h(
                          'a',
                          { class: 'title', href: hrefFor('encontrada', p.id) },
                          p.displayName,
                        ),
                        h(
                          'span',
                          { class: 'sub' },
                          [p.segment, place(p), strongest(p)[0]?.summary]
                            .filter(Boolean)
                            .join(' · '),
                        ),
                      ),
                      priorityBadge(p),
                    ),
                  ),
              )
            : emptyState(
                'Nenhuma oportunidade ainda.',
                'Empresas com prioridade alta ou média aparecem aqui.',
              ),
          h('a', { class: 'linkish small', href: '#descobrir-empresas' }, 'Ver todas'),
        ),
        card(
          'Radar de sinais',
          null,
          radar.length
            ? h(
                'div',
                { class: 'd-radar' },
                radar.map((sg) =>
                  h(
                    'div',
                    {},
                    h(
                      'p',
                      { class: 'small' },
                      h(
                        'a',
                        { href: hrefFor('encontrada', sg.prospect.id) },
                        h('strong', {}, sg.prospect.displayName),
                      ),
                      h(
                        'span',
                        { class: 'muted' },
                        ` · encontrado em ${localDay(sg.discoveredAt)}`,
                      ),
                    ),
                    signalItem(sg, sg.prospect, { compact: true }),
                  ),
                ),
              )
            : emptyState('Nenhum sinal nos últimos 30 dias.'),
        ),
      ),
    );
    const runs = store.runs.slice(0, 8);
    kids.push(
      card(
        'Pesquisas recentes',
        null,
        runs.length
          ? h('ul', { class: 'rows' }, runs.map(runRow))
          : emptyState(
              'Nenhuma pesquisa ainda.',
              'Escreva acima o tipo de empresa que você procura.',
            ),
      ),
    );
    return kids;
  }

  function runPage(run) {
    if (!run)
      return [
        store.discoveryReady
          ? emptyState(
              'Pesquisa não encontrada.',
              'Ela pode ter sido excluída.',
              h('a', { class: 'btn small', href: '#descobrir' }, 'Voltar para Descobrir'),
            )
          : h('p', { class: 'muted', role: 'status' }, 'Carregando…'),
      ];
    const live = activeDiscovery.runId === run.id;
    const kids = [];
    const head = h(
      'header',
      { class: 'page-head' },
      h(
        'div',
        {},
        h('a', { class: 'd-back small', href: '#descobrir' }, '← Descobrir'),
        h('h1', {}, run.request.length > 90 ? `${run.request.slice(0, 90)}…` : run.request),
        run.request.length > 90
          ? h(
              'details',
              {},
              h('summary', { class: 'small' }, 'Pedido completo'),
              h('p', {}, run.request),
            )
          : null,
        h(
          'p',
          { class: 'small muted' },
          `${TRIGGER_LABELS[run.trigger] || 'Você'} · ${formatWhen(run.createdAt)}`,
          ' ',
          runBadge(run),
        ),
      ),
      run.status === 'completed' && !run.monitorId
        ? h(
            'div',
            { class: 'actions' },
            h(
              'button',
              {
                class: 'btn ghost small',
                type: 'button',
                onclick: () => {
                  s.monitorDraft = { name: run.request.slice(0, 60), request: run.request };
                  location.hash = '#descobrir-monitoramentos';
                },
              },
              'Monitorar este pedido',
            ),
          )
        : null,
    );
    kids.push(head);

    const again = (label) =>
      h(
        'button',
        {
          class: 'btn small',
          type: 'button',
          disabled: !canRun() || s.busy.has('again'),
          onclick: () =>
            act('again', async () => {
              const id = await startDiscovery({ request: run.request, options: run.options || {} });
              location.hash = hrefFor('pesquisa', id);
            }),
        },
        label,
      );

    if (run.status === 'running' && live) kids.push(runPanel(run));
    else if (run.status === 'running')
      kids.push(
        h(
          'div',
          { class: 'box warn' },
          'Esta pesquisa aparece como em andamento, mas não está rodando nesta janela: ou está em outra janela do app, ou parou no meio. Se parou, ela é marcada como interrompida em alguns minutos.',
        ),
      );
    else if (run.status === 'failed')
      kids.push(
        h(
          'div',
          { class: 'box bad', role: 'alert' },
          h('p', {}, run.error || FAILURE_MESSAGES[run.failureCode] || FAILURE_MESSAGES.unexpected),
          h('div', { class: 'd-actions' }, again('Tentar de novo')),
        ),
      );
    else if (run.status === 'cancelled')
      kids.push(
        h(
          'div',
          { class: 'box' },
          h('p', {}, 'Pesquisa cancelada. O que o Claude Code já tinha lido não foi aproveitado.'),
          h('div', { class: 'd-actions' }, again('Pesquisar de novo')),
        ),
      );
    else if (run.status === 'completed') {
      const u = run.usage || {};
      const d = run.discarded;
      kids.push(
        h(
          'div',
          { class: 'box ok' },
          h(
            'p',
            {},
            `Concluída ${formatWhen(run.finishedAt)} · ${plural(run.progress?.prospects || 0, 'empresa', 'empresas')} (${run.progress?.newProspects || 0} nova(s)) · ${u.searches ?? 0} busca(s) · ${u.pagesOpened ?? 0} página(s) lida(s)${u.durationMs ? ` · ${formatDuration(u.durationMs)}` : ''}`,
          ),
          run.notes ? h('p', { class: 'small' }, `Observação do Claude: ${run.notes}`) : null,
          d && (d.companies || d.sources || d.signals)
            ? h(
                'p',
                { class: 'small muted' },
                `O app descartou ${joinList(
                  [
                    d.companies &&
                      plural(
                        d.companies,
                        'empresa sem fonte conferida',
                        'empresas sem fonte conferida',
                      ),
                    d.sources &&
                      plural(
                        d.sources,
                        'fonte fora do que o Claude Code abriu ou viu',
                        'fontes fora do que o Claude Code abriu ou viu',
                      ),
                    d.signals &&
                      plural(
                        d.signals,
                        'sinal sem base no trecho citado',
                        'sinais sem base no trecho citado',
                      ),
                  ].filter(Boolean),
                )}.`,
              )
            : null,
        ),
      );
    }

    if (run.intent) {
      const it = run.intent;
      kids.push(
        card(
          'Como o pedido foi entendido',
          null,
          h(
            'div',
            { class: 'd-intent' },
            it.summary ? h('p', {}, it.summary) : null,
            h(
              'dl',
              { class: 'pairs' },
              [
                ['Setor', it.segment || 'não informado'],
                ['Região', it.region?.label || 'Brasil'],
                [
                  'Sinais',
                  it.signals.map((t) => SIGNAL_TYPE_LABELS[t]).join(', ') || 'nenhum pedido',
                ],
                [
                  'Serviços ligados',
                  it.services.map((t) => SERVICE_HINT_LABELS[t]).join(', ') || '—',
                ],
                ['Quantidade', `até ${it.quantity}`],
                ['Profundidade', DEPTH_OPTIONS.find(([v]) => v === it.depth)?.[1] || it.depth],
                [
                  'Cliente ideal',
                  run.icpName
                    ? `${run.icpName}${run.offerName ? ` (oferta "${run.offerName}")` : ''}`
                    : 'nenhum ICP ativo: triagem sem comparar com o cliente ideal',
                ],
                [
                  'Pesos da triagem',
                  run.scoringModelVersionId
                    ? `modelo de score da oferta "${run.offerName || ''}"`
                    : 'padrão do Prospector',
                ],
              ].map(([k, v]) =>
                h('div', { class: 'pair' }, h('dt', { class: 'k' }, k), h('dd', {}, v)),
              ),
            ),
            it.defaultsApplied?.length
              ? h(
                  'p',
                  { class: 'small muted' },
                  `Preenchido por padrão: ${it.defaultsApplied.join(' ')}`,
                )
              : null,
            run.trail?.searches?.length
              ? h(
                  'details',
                  {},
                  h('summary', { class: 'small' }, `Buscas feitas (${run.trail.searches.length})`),
                  h(
                    'ul',
                    { class: 'small' },
                    run.trail.searches.map((q) => h('li', {}, q)),
                  ),
                )
              : null,
            run.trail?.pages?.length
              ? h(
                  'details',
                  {},
                  h('summary', { class: 'small' }, `Páginas abertas (${run.trail.pages.length})`),
                  h(
                    'ul',
                    { class: 'small' },
                    run.trail.pages.map((p) =>
                      h(
                        'li',
                        {},
                        link(p.url),
                        p.ok === false ? h('span', { class: 'muted' }, ' · não abriu') : null,
                      ),
                    ),
                  ),
                )
              : null,
          ),
        ),
      );
    }

    if (run.status === 'completed') {
      const all = (run.prospectIds || []).map(prospectById).filter(Boolean);
      const shown = sortProspects(all.filter((p) => p.status !== 'dismissed'));
      const hidden = all.length - shown.length;
      kids.push(
        card(
          'Empresas encontradas',
          shown.length,
          h(
            'div',
            { class: 'd-list' },
            shown.length
              ? [
                  h('p', { class: 'small muted' }, PRIORITY_NOTE),
                  shown.map((p) =>
                    prospectCard(p, { isNew: (run.newProspectIds || []).includes(p.id) }),
                  ),
                ]
              : hidden > 0
                ? emptyState('Você ignorou todas as empresas desta pesquisa.')
                : emptyState(
                    'Nenhuma empresa encontrada com fontes que sustentem o pedido.',
                    'Nada foi inventado para preencher a lista.',
                  ),
            hidden > 0
              ? h(
                  'p',
                  { class: 'small muted' },
                  `${plural(hidden, 'empresa ignorada não aparece', 'empresas ignoradas não aparecem')}. `,
                  h(
                    'button',
                    {
                      class: 'linkish small',
                      type: 'button',
                      onclick: () => {
                        s.filters = { status: 'dismissed', priority: '', signal: '' };
                        location.hash = '#descobrir-empresas';
                      },
                    },
                    'Ver as ignoradas',
                  ),
                )
              : null,
          ),
        ),
      );
    }
    kids.push(
      h(
        'p',
        { class: 'small muted' },
        `Prompt ${run.promptVersion} · triagem ${run.triageRubric} · ${run.model || 'modelo padrão'}`,
      ),
    );
    return kids;
  }

  function listPage() {
    const f = s.filters;
    const select = (key, label, options) =>
      h(
        'label',
        { class: 'field' },
        h('span', {}, label),
        h(
          'select',
          {
            onchange: (e) => {
              f[key] = e.target.value;
              refresh();
            },
          },
          options.map(([v, l]) => h('option', { value: v, selected: f[key] === v }, l)),
        ),
      );
    const list = sortProspects(
      store.prospects.filter(
        (p) =>
          (f.status ? p.status === f.status : p.status !== 'dismissed') &&
          (!f.priority || p.priority === f.priority) &&
          (!f.signal || (p.signals || []).some((sg) => sg.type === f.signal)),
      ),
    );
    return [
      h(
        'header',
        { class: 'page-head' },
        h(
          'div',
          {},
          h('a', { class: 'd-back small', href: '#descobrir' }, '← Descobrir'),
          h('h1', {}, 'Empresas encontradas'),
          h(
            'p',
            {},
            'Tudo o que as pesquisas encontraram, sem repetir a mesma empresa. As ignoradas só aparecem no filtro "Ignorada".',
          ),
        ),
      ),
      h(
        'div',
        { class: 'card d-filterbar' },
        select('status', 'Situação', [
          ['', 'Todas (sem ignoradas)'],
          ...Object.entries(PROSPECT_STATUS_LABELS),
        ]),
        select('priority', 'Prioridade', [['', 'Todas'], ...Object.entries(PRIORITY_BAND_LABELS)]),
        select('signal', 'Sinal', [['', 'Todos'], ...Object.entries(SIGNAL_TYPE_LABELS)]),
        h(
          'button',
          {
            class: 'btn ghost small',
            type: 'button',
            onclick: () => {
              s.filters = { status: '', priority: '', signal: '' };
              refresh();
            },
          },
          'Limpar',
        ),
      ),
      h(
        'p',
        { class: 'small muted' },
        `${plural(list.length, 'empresa', 'empresas')}. ${PRIORITY_NOTE}`,
      ),
      list.length
        ? h(
            'div',
            { class: 'd-list' },
            list.slice(0, 60).map((p) => prospectCard(p)),
          )
        : emptyState('Nenhuma empresa encontrada com esses filtros.'),
    ];
  }

  function prospectPage(p) {
    if (!p)
      return [
        store.discoveryReady
          ? emptyState(
              'Empresa não encontrada.',
              null,
              h(
                'a',
                { class: 'btn small', href: '#descobrir-empresas' },
                'Ver empresas encontradas',
              ),
            )
          : h('p', { class: 'muted', role: 'status' }, 'Carregando…'),
      ];
    const a = p.assessment;
    const dims = a?.dimensions || {};
    return [
      h(
        'header',
        { class: 'page-head' },
        h(
          'div',
          {},
          h('a', { class: 'd-back small', href: '#descobrir-empresas' }, '← Empresas encontradas'),
          h('h1', {}, p.displayName),
          facts(p),
          h(
            'div',
            { class: 'd-badges' },
            priorityBadge(p),
            h('span', { class: 'badge' }, PROSPECT_STATUS_LABELS[p.status]),
            p.isDemo ? h('span', { class: 'badge demo' }, 'DEMO') : null,
          ),
        ),
      ),
      h(
        'div',
        { class: 'grid-2' },
        card('Próximo passo', null, h('div', { class: 'd-actions' }, prospectActions(p))),
        card(
          'Dados básicos',
          null,
          h(
            'dl',
            { class: 'pairs' },
            [
              [
                'Resumo',
                p.description
                  ? `${p.description} (feito a partir das fontes; não é evidência)`
                  : '—',
              ],
              [
                'CNPJ',
                p.cnpj
                  ? `${formatCnpj(p.cnpj)} (escrito no site oficial)`
                  : 'não encontrado no site',
              ],
              ['Setor', p.segment || '—'],
              ['Local', place(p) || '—'],
              ['Vista pela primeira vez', formatWhen(p.firstSeenAt)],
              ['Vista pela última vez', formatWhen(p.lastSeenAt)],
            ].map(([k, v]) =>
              h('div', { class: 'pair' }, h('dt', { class: 'k' }, k), h('dd', {}, v)),
            ),
          ),
        ),
      ),
      card(
        'Triagem',
        null,
        h(
          'div',
          { class: 'd-triage' },
          h(
            'p',
            {},
            priorityBadge(p),
            ' ',
            p.priorityScore != null ? `${p.priorityScore} de 100 · ` : '',
            `${ANALYSIS_CONFIDENCE_LABELS[p.confidence]} · cobertura ${Math.round((a?.coverage || 0) * 100)}%`,
          ),
          h(
            'dl',
            { class: 'pairs' },
            Object.entries(TRIAGE_DIMENSION_LABELS).map(([key, label]) =>
              h(
                'div',
                { class: 'pair' },
                h('dt', { class: 'k' }, label),
                h('dd', {}, dims[key] == null ? 'Sem evidência' : `${dims[key]} de 100`),
              ),
            ),
          ),
          a?.gates?.length
            ? h('div', { class: 'box warn' }, `Bloqueios: ${a.gates.join('; ')}`)
            : null,
          a?.reasons?.length
            ? [
                h('h3', {}, 'Motivos'),
                h(
                  'ul',
                  { class: 'd-reasons small' },
                  a.reasons.map((r) => reasonLine(r, p)),
                ),
              ]
            : null,
          a?.missing?.length
            ? [
                h('h3', {}, 'O que falta saber'),
                h(
                  'ul',
                  { class: 'd-reasons small' },
                  a.missing.map((m) => h('li', {}, m)),
                ),
              ]
            : null,
          h(
            'p',
            { class: 'small muted' },
            a?.icpVersionId || a?.scoringModelVersionId
              ? `${PRIORITY_NOTE} Triagem feita com o ICP e o modelo de score da Estratégia que estavam ativos na pesquisa.`
              : `${PRIORITY_NOTE} Sem ICP ativo quando a pesquisa rodou, a triagem usou os pesos padrão.`,
          ),
        ),
      ),
      card(
        'Sinais comerciais',
        (p.signals || []).length,
        (p.signals || []).length
          ? h(
              'div',
              { class: 'd-list' },
              strongest(p).map((sg) => signalItem(sg, p)),
            )
          : emptyState('Nenhum sinal comercial encontrado nas fontes.'),
      ),
      card(
        'Fontes',
        (p.sources || []).length,
        h(
          'ul',
          { class: 'd-sources' },
          (p.sources || []).map((src) =>
            h(
              'li',
              {},
              h(
                'p',
                { class: 'source' },
                h('span', { class: 'tag' }, PROSPECT_SOURCE_RELATION_LABELS[src.relation]),
                link(src.url, src.title || src.host),
                h(
                  'span',
                  { class: `check ${src.check}` },
                  src.check === 'opened' ? 'página aberta pelo Claude' : 'vista na busca',
                ),
              ),
              src.snippet ? h('blockquote', {}, src.snippet) : null,
              h(
                'p',
                { class: 'small muted' },
                `coletada em ${localDay(src.capturedAt)}`,
                src.publishedAt ? ` · publicada em ${formatDate(src.publishedAt)}` : '',
              ),
            ),
          ),
        ),
      ),
      p.lastRunId
        ? h(
            'a',
            { class: 'linkish small', href: hrefFor('pesquisa', p.lastRunId) },
            'Ver a pesquisa que a encontrou por último',
          )
        : null,
    ];
  }

  function monitorForm() {
    const draft = s.monitorDraft || {};
    const name = h('input', {
      type: 'text',
      maxlength: 120,
      required: true,
      value: draft.name || '',
    });
    const request = h('textarea', { maxlength: DISCOVERY_REQUEST_MAX, required: true, rows: 3 });
    request.value = draft.request || '';
    const frequency = h(
      'select',
      {},
      Object.entries(MONITOR_FREQUENCY_LABELS).map(([v, l]) =>
        h('option', { value: v, selected: (draft.frequency || 'daily') === v }, l),
      ),
    );
    const searches = h('input', { type: 'number', min: 1, max: 6, value: draft.maxSearches || 3 });
    const prospects = h('input', {
      type: 'number',
      min: 1,
      max: 30,
      value: draft.maxProspects || 15,
    });
    const error = h('div', { class: 'box bad', role: 'alert', hidden: true });
    return h(
      'form',
      {
        class: 'form',
        onsubmit: async (event) => {
          event.preventDefault();
          error.hidden = true;
          try {
            await saveMonitor({
              id: draft.id,
              name: name.value,
              request: request.value,
              frequency: frequency.value,
              maxSearches: Number(searches.value),
              maxProspects: Number(prospects.value),
            });
            s.monitorDraft = null;
            build();
          } catch (e) {
            error.textContent = e?.code ? dbMessage(e) : e.message;
            error.hidden = false;
          }
        },
      },
      h('label', { class: 'field' }, h('span', {}, 'Nome'), name),
      h('label', { class: 'field' }, h('span', {}, 'O que procurar'), request),
      h(
        'div',
        { class: 'd-filters' },
        h('label', { class: 'field' }, h('span', {}, 'Frequência'), frequency),
        h(
          'label',
          { class: 'field' },
          h('span', {}, 'Buscas por execução'),
          searches,
          h('span', { class: 'hint' }, 'De 1 a 6.'),
        ),
        h(
          'label',
          { class: 'field' },
          h('span', {}, 'Empresas por execução'),
          prospects,
          h('span', { class: 'hint' }, 'De 1 a 30.'),
        ),
      ),
      error,
      h(
        'div',
        { class: 'actions' },
        h(
          'button',
          { class: 'btn accent', type: 'submit' },
          draft.id ? 'Salvar monitoramento' : 'Criar monitoramento',
        ),
        s.monitorDraft
          ? h(
              'button',
              {
                class: 'btn ghost',
                type: 'button',
                onclick: () => {
                  s.monitorDraft = null;
                  build();
                },
              },
              'Cancelar',
            )
          : null,
      ),
    );
  }

  function monitorsList() {
    const list = store.monitors.filter((m) => s.showArchived || m.status !== 'archived');
    const archived = store.monitors.filter((m) => m.status === 'archived').length;
    return [
      list.length
        ? h(
            'div',
            { class: 'd-list' },
            list.map((m) =>
              h(
                'article',
                { class: 'd-prospect' },
                h(
                  'div',
                  { class: 'd-title' },
                  h('strong', {}, m.name),
                  h(
                    'span',
                    { class: `badge ${m.status === 'active' ? 'success' : ''}` },
                    MONITOR_STATUS_LABELS[m.status],
                  ),
                ),
                h('p', {}, m.request),
                h(
                  'p',
                  { class: 'small muted' },
                  [
                    MONITOR_FREQUENCY_LABELS[m.frequency],
                    `até ${m.maxSearches} buscas e ${m.maxProspects} empresas por execução`,
                    m.status === 'active' && m.nextRunAt
                      ? `próxima: ${formatWhen(m.nextRunAt)}`
                      : null,
                    m.missedRuns
                      ? plural(m.missedRuns, 'execução perdida', 'execuções perdidas')
                      : null,
                  ]
                    .filter(Boolean)
                    .join(' · '),
                ),
                m.lastRunId
                  ? h(
                      'a',
                      { class: 'linkish small', href: hrefFor('pesquisa', m.lastRunId) },
                      `Última execução: ${formatWhen(m.lastRunAt)}`,
                    )
                  : null,
                h(
                  'div',
                  { class: 'd-actions' },
                  m.status !== 'archived'
                    ? h(
                        'button',
                        {
                          class: 'btn small',
                          type: 'button',
                          disabled: !canRun() || s.busy.has(`now-${m.id}`),
                          onclick: () =>
                            act(`now-${m.id}`, async () => {
                              const id = await runMonitorNow(m);
                              location.hash = hrefFor('pesquisa', id);
                            }),
                        },
                        'Rodar agora',
                      )
                    : null,
                  m.status === 'active'
                    ? h(
                        'button',
                        {
                          class: 'btn ghost small',
                          type: 'button',
                          onclick: () => act(`st-${m.id}`, () => setMonitorStatus(m, 'paused')),
                        },
                        'Pausar',
                      )
                    : h(
                        'button',
                        {
                          class: 'btn ghost small',
                          type: 'button',
                          onclick: () => act(`st-${m.id}`, () => setMonitorStatus(m, 'active')),
                        },
                        m.status === 'archived' ? 'Reativar' : 'Retomar',
                      ),
                  m.status !== 'archived'
                    ? h(
                        'button',
                        {
                          class: 'btn ghost small',
                          type: 'button',
                          onclick: () => act(`st-${m.id}`, () => setMonitorStatus(m, 'archived')),
                        },
                        'Arquivar',
                      )
                    : null,
                  h(
                    'button',
                    {
                      class: 'btn ghost small',
                      type: 'button',
                      onclick: () => {
                        s.monitorDraft = { ...m };
                        build();
                        root.querySelector('form input')?.focus();
                      },
                    },
                    'Editar',
                  ),
                ),
              ),
            ),
          )
        : emptyState(
            'Nenhum monitoramento ainda.',
            'Crie um acima ou use "Monitorar este pedido" numa pesquisa concluída.',
          ),
      archived
        ? h(
            'button',
            {
              class: 'linkish small',
              type: 'button',
              onclick: () => {
                s.showArchived = !s.showArchived;
                refresh();
              },
            },
            s.showArchived ? 'Esconder arquivados' : `Mostrar arquivados (${archived})`,
          )
        : null,
    ];
  }

  // ---------------------------------------------------------------------------
  // Montagem: partes fixas (formulários) e partes que se redesenham com os dados
  // ---------------------------------------------------------------------------
  function build() {
    const name = s.route.name;
    dynamic = h('div', { class: 'd-dynamic' });
    if (name === 'descobrir') {
      root.replaceChildren(
        h(
          'header',
          { class: 'page-head' },
          h(
            'div',
            {},
            h('h1', {}, 'Descobrir'),
            h(
              'p',
              {},
              'Encontre empresas novas: o Claude Code pesquisa na internet e lê os sites; as regras do Prospector conferem as fontes, as datas e fazem a triagem.',
            ),
          ),
          h(
            'div',
            { class: 'actions' },
            h(
              'a',
              { class: 'btn ghost small', href: '#descobrir-empresas' },
              icon('building', 14),
              'Empresas encontradas',
            ),
            h(
              'a',
              { class: 'btn ghost small', href: '#descobrir-monitoramentos' },
              icon('eye', 14),
              'Monitoramentos',
            ),
          ),
        ),
        card('Nova pesquisa', null, searchForm()),
        dynamic,
      );
    } else if (name === 'descobrir-monitoramentos') {
      root.replaceChildren(
        h(
          'header',
          { class: 'page-head' },
          h(
            'div',
            {},
            h('a', { class: 'd-back small', href: '#descobrir' }, '← Descobrir'),
            h('h1', {}, 'Monitoramentos'),
            h(
              'p',
              {},
              'Pesquisas que se repetem sozinhas enquanto o app está aberto: uma por vez, só com o Claude Code livre. Execuções perdidas com o app fechado viram uma só.',
            ),
          ),
        ),
        card(
          s.monitorDraft?.id ? 'Editar monitoramento' : 'Novo monitoramento',
          null,
          monitorForm(),
        ),
        dynamic,
      );
    } else {
      root.replaceChildren(dynamic);
    }
    refresh();
  }

  function refresh() {
    if (!dynamic) return;
    const name = s.route.name;
    let kids;
    if (name === 'descobrir') kids = homeDynamic();
    else if (name === 'descobrir-monitoramentos') kids = monitorsList();
    else if (name === 'descobrir-empresas') kids = listPage();
    else if (name === 'pesquisa') kids = runPage(runById(s.route.param));
    else if (name === 'encontrada') kids = prospectPage(prospectById(s.route.param));
    else kids = [];
    // Não redesenha a lista enquanto a pessoa escreve o motivo de ignorar.
    if (
      s.ignoring &&
      root.contains(document.activeElement) &&
      document.activeElement.closest('.d-reason')
    )
      return;
    dynamic.replaceChildren(...kids.flat().filter(Boolean));
    const hint = $('#d-engine-hint', root);
    if (hint) hint.textContent = engineHint();
    const submit = $('#d-submit', root);
    if (submit) submit.disabled = !canRun();
    paintRun();
  }

  const offs = [
    bus.on('discovery', refresh),
    bus.on('engine', refresh),
    bus.on('companies', refresh),
    bus.on('run', () => {
      paintRun();
      if (s.route.name === 'descobrir' && Date.now() - lastRunPaint > 3000) {
        lastRunPaint = Date.now();
        refresh();
      }
    }),
  ];
  build();
  return {
    update(next) {
      const same = next.name === s.route.name && next.param === s.route.param;
      s.route = next;
      s.ignoring = null;
      if (!same) {
        build();
        window.scrollTo({ top: 0 });
      }
    },
    destroy: () => offs.forEach((off) => off()),
  };
}
