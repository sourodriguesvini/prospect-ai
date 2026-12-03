// Empresas: lista à esquerda, dossiê à direita. Rotas #empresas e #empresa-<id>.
import { VERDICTS } from '../lib/catalog.js';
import { PROSPECT_DECISION_LABELS } from '../vendor/dominio.js';
import { $, formatDuration, formatWhen, h, icon, link, replaceKeepingFocus } from '../lib/dom.js';
import { canRun, engine } from '../lib/engine.js';
import { field as formField, input as textInput } from '../lib/forms.js';
import { bus, companyById, dbMessage, store } from '../lib/store.js';
import { hrefFor } from '../nav.js';
import {
  activeAnalysis,
  cancelAnalysis,
  deleteCompany,
  saveCompany,
  startAnalysis,
  watchAnalyses,
} from '../services/companies.js';
import {
  activeSuppression,
  contactHoldOf,
  holdText,
  openOpportunity,
  openOpportunityFor,
  resolveContactHold,
} from '../services/relationship.js';
import { activeBrand, startBrandAudit, watchBrands } from '../services/brand.js';
import { activeReview, canReview, cancelReview, startReview } from '../services/review.js';
import { analysisView, statusBox } from './dossier.js';
import { brandSection } from './marca.js';

/** Contato retido pela investigação e ainda não decidido por você. */
const heldContact = (c) => Boolean(c.contactHold && !c.contactHold.dismissedAt);

/** Filtro da lista: decisão do dossiê, veredito das investigações antigas, retenção ou sem análise. */
function matchesFilter(c, value) {
  if (value === 'all') return true;
  if (value === 'none') return !c.lastVerdict;
  if (value === 'hold') return heldContact(c);
  if (value.startsWith('d:')) return c.lastDecision === value.slice(2);
  if (value.startsWith('v:')) return !c.lastDecision && c.lastVerdict === value.slice(2);
  return true;
}

/** O que o Claude Code está fazendo por uma empresa, na lista (pela tarefa do motor). */
const RUN_LABELS = {
  analise: 'investigando agora',
  revisao: 'revisando as hipóteses',
  marca: 'auditando a marca',
  abordagem: 'preparando a abordagem',
  mensagem: 'escrevendo a mensagem',
  resposta: 'lendo a resposta',
};

const LOG_LABELS = {
  search: 'Busca',
  fetch: 'Abrindo',
  ok: 'Lida',
  fail: 'Não abriu',
  text: 'Claude',
  info: '',
};

export function mount(root, route) {
  const s = {
    selectedId: route.name === 'empresa' ? route.param : null,
    filter: '',
    verdictFilter: 'all',
    form: null,
    confirmDelete: false,
    analyses: [],
    analysesState: 'idle',
    analysisId: null,
    evidenceTab: 'all',
    notice: '',
    brands: [],
    brandsState: 'idle',
    brandId: null,
    brandImages: new Map(),
  };
  let stopAnalyses = null;
  let stopBrands = null;

  const side = h('aside', { class: 'card side', 'aria-label': 'Lista de empresas' });
  const detail = h('section', { class: 'card detail', 'aria-label': 'Dossiê', tabindex: '-1' });
  const split = h(
    'div',
    { class: 'split', 'data-view': s.selectedId ? 'detail' : 'list' },
    side,
    detail,
  );
  root.replaceChildren(
    h(
      'header',
      { class: 'page-head' },
      h(
        'div',
        {},
        h('h1', {}, 'Empresas'),
        h(
          'p',
          {},
          'Cadastre empresas e investigue cada uma com o Claude Code: acontecimentos com fonte, evidências tipadas e a tese comercial.',
        ),
      ),
      h(
        'div',
        { class: 'actions' },
        h('a', { class: 'btn ghost', href: '#monitoramento' }, icon('eye', 16), 'Monitoramento'),
        h(
          'button',
          { class: 'btn', type: 'button', onclick: () => openForm('new') },
          icon('plus', 16),
          'Nova empresa',
        ),
      ),
    ),
    split,
  );

  // -------------------------------------------------------------------------------------------
  function select(id, { focus = false } = {}) {
    if (s.selectedId !== id) {
      s.selectedId = id;
      s.analysisId = null;
      s.confirmDelete = false;
      s.evidenceTab = 'all';
      s.notice = '';
      s.brandId = null;
      subscribeAnalyses();
      subscribeBrands();
    }
    split.dataset.view = id ? 'detail' : 'list';
    const target = id ? hrefFor('empresa', id) : '#empresas';
    if (location.hash !== target) history.replaceState(null, '', target);
    renderSide();
    renderDetail();
    if (focus) detail.focus({ preventScroll: false });
  }

  function subscribeAnalyses() {
    stopAnalyses?.();
    stopAnalyses = null;
    s.analyses = [];
    s.analysesState = s.selectedId && store.db ? 'loading' : 'idle';
    if (!s.selectedId || !store.db) return;
    stopAnalyses = watchAnalyses(
      s.selectedId,
      (docs) => {
        s.analyses = docs;
        s.analysesState = 'ready';
        renderDetail();
      },
      (state, message) => {
        s.analysesState = state;
        if (state === 'error') s.notice = message;
        renderDetail();
      },
    );
  }

  function subscribeBrands() {
    stopBrands?.();
    stopBrands = null;
    s.brands = [];
    s.brandsState = s.selectedId && store.db ? 'loading' : 'idle';
    if (!s.selectedId || !store.db) return;
    stopBrands = watchBrands(
      s.selectedId,
      (docs) => {
        s.brands = docs;
        s.brandsState = 'ready';
        renderDetail();
      },
      (state, message) => {
        s.brandsState = state;
        if (state === 'error') s.notice = message;
        renderDetail();
      },
    );
  }

  // -------------------------------------------------------------------------------------------
  function renderSide() {
    const term = s.filter.trim().toLowerCase();
    const all = store.companies;
    const items = all.filter(
      (c) =>
        (!term || `${c.name} ${c.city || ''} ${c.sector || ''}`.toLowerCase().includes(term)) &&
        matchesFilter(c, s.verdictFilter),
    );
    let stateText = '';
    if (!store.db)
      stateText =
        store.state === 'missing'
          ? 'O armazenamento no claude.ai não está disponível aqui. Entre na sua conta do Claude.'
          : 'Conectando ao armazenamento…';
    else if (store.state === 'error') stateText = store.error;
    else if (store.state === 'slow') stateText = 'O armazenamento está demorando a responder.';
    else if (store.state === 'loading') stateText = 'Carregando…';
    else if (!all.length) stateText = 'Nenhuma empresa ainda. Comece por "Nova empresa".';
    else if (!items.length) stateText = 'Nenhuma empresa com esse filtro.';

    const filterInput = h('input', {
      type: 'search',
      placeholder: 'Filtrar por nome, cidade ou setor',
      'aria-label': 'Filtrar empresas',
      value: s.filter,
      oninput: (event) => {
        s.filter = event.target.value;
        renderList();
      },
    });
    const verdictSelect = h(
      'select',
      {
        'aria-label': 'Filtrar pela decisão',
        onchange: (event) => {
          s.verdictFilter = event.target.value;
          renderList();
        },
      },
      [
        ['all', 'Todas as decisões'],
        ...Object.entries(PROSPECT_DECISION_LABELS).map(([k, label]) => [`d:${k}`, label]),
        ...Object.entries(VERDICTS).map(([k, v]) => [`v:${k}`, `${v.label} (investigação antiga)`]),
        ['hold', 'Contato retido'],
        ['none', 'Sem análise'],
      ].map(([value, label]) => h('option', { value, selected: s.verdictFilter === value }, label)),
    );
    const list = h('ul', { class: 'companies' });
    const stateEl = h('div', { class: 'muted small', role: 'status' }, stateText);
    function renderList() {
      renderSide();
      const input = side.querySelector('input[type="search"]');
      input?.focus();
      input?.setSelectionRange(input.value.length, input.value.length);
    }
    list.replaceChildren(
      ...items.map((c) => {
        const verdict = VERDICTS[c.lastVerdict];
        const running = engine.run?.context?.companyId === c.id ? engine.run : null;
        return h(
          'li',
          {},
          h(
            'button',
            {
              class: 'company-item',
              type: 'button',
              'aria-current': c.id === s.selectedId ? 'true' : 'false',
              onclick: () => select(c.id, { focus: true }),
            },
            h(
              'span',
              { class: 'name' },
              c.name || 'Sem nome',
              c.isDemo
                ? h('span', { class: 'badge demo', style: 'margin-left:6px' }, 'DEMO')
                : null,
              heldContact(c)
                ? h('span', { class: 'badge danger', style: 'margin-left:6px' }, 'contato retido')
                : c.lastDecision === 'do_not_prospect'
                  ? h(
                      'span',
                      { class: 'badge warning', style: 'margin-left:6px' },
                      'não prospectar',
                    )
                  : null,
            ),
            h(
              'span',
              { class: 'muted small' },
              [
                c.city,
                running
                  ? RUN_LABELS[running.task] || 'com o Claude Code agora'
                  : verdict
                    ? PROSPECT_DECISION_LABELS[c.lastDecision] || verdict.label
                    : 'sem análise',
              ]
                .filter(Boolean)
                .join(' · '),
            ),
          ),
        );
      }),
    );
    const kids = [
      h(
        'div',
        { class: 'side-head' },
        h('h2', {}, 'Lista'),
        h(
          'span',
          { class: 'muted small num' },
          all.length ? `${items.length} de ${all.length}` : '',
        ),
      ),
      s.form ? formView() : null,
      filterInput,
      verdictSelect,
      stateEl,
      list,
    ];
    side.replaceChildren(...kids.filter(Boolean));
  }

  function openForm(mode, company) {
    s.form = { mode, id: company?.id, company };
    split.dataset.view = 'list';
    renderSide();
    side.querySelector('input[name="name"]')?.focus();
  }

  function closeForm() {
    s.form = null;
    if (s.selectedId) split.dataset.view = 'detail';
    renderSide();
  }

  function formView() {
    const company = s.form.company;
    const field = (name, label, hint, attrs = {}) =>
      h(
        'label',
        { class: 'field' },
        h('span', {}, label, hint ? h('span', { class: 'hint' }, ` ${hint}`) : null),
        h('input', { type: 'text', name, value: company?.[name] || '', ...attrs }),
      );
    const error = h('p', { class: 'small', role: 'alert', style: 'color: var(--danger)' });
    return h(
      'form',
      {
        class: 'form box',
        onsubmit: async (event) => {
          event.preventDefault();
          const data = Object.fromEntries(new FormData(event.currentTarget));
          const button = event.currentTarget.querySelector('button[type="submit"]');
          button.disabled = true;
          try {
            const id = await saveCompany({ ...data, id: s.form.id });
            s.form = null;
            select(id, { focus: true });
          } catch (e) {
            error.textContent = e?.code ? dbMessage(e) : e.message;
            button.disabled = false;
          }
        },
      },
      h('h3', {}, s.form.mode === 'edit' ? 'Editar empresa' : 'Nova empresa'),
      field('name', 'Nome', '', { required: true, maxlength: 120, autocomplete: 'off' }),
      field('website', 'Site', '(opcional)', {
        inputmode: 'url',
        maxlength: 300,
        placeholder: 'exemplo.com.br',
      }),
      field('city', 'Cidade ou região', '(opcional)', { maxlength: 120 }),
      h(
        'label',
        { class: 'field' },
        h(
          'span',
          {},
          'Observações',
          h('span', { class: 'hint' }, ' (opcional; vão para a investigação como contexto)'),
        ),
        h('textarea', { name: 'notes', maxlength: 800 }, company?.notes || ''),
      ),
      error,
      h(
        'div',
        { class: 'actions' },
        h(
          'button',
          { class: 'btn', type: 'submit' },
          s.form.mode === 'edit' ? 'Salvar' : 'Adicionar',
        ),
        h('button', { class: 'btn ghost', type: 'button', onclick: closeForm }, 'Cancelar'),
      ),
    );
  }

  // -------------------------------------------------------------------------------------------
  function renderDetail() {
    const company = companyById(s.selectedId);
    if (!company) {
      detail.replaceChildren(
        h(
          'div',
          { class: 'empty' },
          h(
            'h2',
            {},
            s.selectedId && store.state === 'ready'
              ? 'Empresa não encontrada'
              : 'Escolha uma empresa ou adicione uma nova',
          ),
          h(
            'p',
            { class: 'muted' },
            'O Claude Code pesquisa na internet, abre as páginas que importam e monta o dossiê: acontecimentos com fonte, evidências marcadas como fato, inferência ou hipótese, e a tese comercial para a Found Studio ou a Blummy.',
          ),
          h('p', { class: 'muted' }, 'Nada é enviado a ninguém por aqui.'),
        ),
      );
      return;
    }
    // A auditoria da marca (seção Marca e site) e a revisão das hipóteses têm o próprio andamento.
    const runningHere =
      engine.run?.context?.companyId === company.id && engine.run.task === 'analise';
    const liveId = runningHere ? engine.run.context.analysisId : null;
    const kids = [
      h(
        'button',
        { class: 'btn ghost small back', type: 'button', onclick: () => select(null) },
        'Voltar à lista',
      ),
      headerView(company),
    ];
    if (s.notice) {
      kids.push(
        h(
          'div',
          { class: 'box bad', role: 'alert' },
          s.notice,
          ' ',
          h(
            'button',
            {
              class: 'linkish',
              type: 'button',
              onclick: () => {
                s.notice = '';
                renderDetail();
              },
            },
            'Fechar',
          ),
        ),
      );
    }
    if (store.db && store.rel.ready && !activeSuppression(company.id)) {
      const hold = contactHoldOf(company.id);
      if (hold) kids.push(holdBox(company, hold));
    }
    if (runningHere) kids.push(runPanel());
    const analyses = s.analyses;
    const current =
      analyses.find((a) => a.id === s.analysisId && a.id !== liveId) ||
      analyses.find((a) => a.status === 'done');
    if (s.analysesState === 'loading' && !analyses.length)
      kids.push(h('p', { class: 'muted' }, 'Carregando as análises…'));
    else if (s.analysesState === 'slow' && !analyses.length)
      kids.push(h('p', { class: 'muted' }, 'O armazenamento está demorando a responder.'));
    else if (!analyses.length && !runningHere) {
      kids.push(
        h(
          'div',
          { class: 'box' },
          h(
            'p',
            {},
            'Ainda sem análise. "Investigar com o Claude" pesquisa a empresa na internet e monta o dossiê. Leva de 3 a 10 minutos e conta no limite da sua assinatura do Claude.',
          ),
        ),
      );
    }
    if (current) {
      kids.push(
        ...analysisView(current, {
          evidenceTab: s.evidenceTab,
          onTab: (key) => {
            s.evidenceTab = key;
            renderDetail();
          },
          review: {
            running: activeReview.analysisId === current.id,
            onCancel: cancelReview,
            disabled: !canRun() || !store.db,
            reason: !store.db
              ? 'Para revisar, abra o app instalado.'
              : !canRun()
                ? engine.run
                  ? 'O Claude Code está ocupado com outra tarefa; a revisão fica disponível quando ela terminar.'
                  : 'O Claude Code não está pronto: veja o aviso no alto da tela.'
                : '',
            onStart: canReview(current)
              ? () => {
                  try {
                    startReview(company, current);
                  } catch (e) {
                    s.notice = e.message;
                  }
                  renderDetail();
                }
              : null,
          },
        }),
      );
    } else {
      const last = analyses.find((a) => a.id !== liveId);
      if (last && last.status !== 'done') kids.push(statusBox(last));
    }
    if (store.db) kids.push(brandView(company));
    if (analyses.length) kids.push(historyView(analyses, current, liveId));
    replaceKeepingFocus(detail, ...kids.filter(Boolean));
    if (runningHere) updateRunPanel();
  }

  function headerView(company) {
    const busy = Boolean(engine.run);
    let reason = '';
    if (busy && engine.run.context?.companyId !== company.id)
      reason = `O Claude Code está ocupado: ${engine.run.label}.`;
    else if (!busy && engine.status !== 'ready') {
      reason =
        engine.status === 'not-desktop'
          ? 'Para investigar, abra o app instalado.'
          : engine.status === 'checking'
            ? 'Conferindo o Claude Code…'
            : 'Resolva o aviso do motor (no alto da tela) para investigar.';
    }
    const actions = s.confirmDelete
      ? [
          h(
            'span',
            {},
            'Excluir a empresa, as análises e as auditorias visuais dela (com as imagens no computador)? Não dá para desfazer.',
          ),
          h(
            'button',
            {
              class: 'btn danger small',
              type: 'button',
              onclick: async () => {
                try {
                  await deleteCompany(company);
                  select(null);
                } catch (e) {
                  s.notice = e?.code ? dbMessage(e) : e.message;
                  s.confirmDelete = false;
                  renderDetail();
                }
              },
            },
            'Excluir de vez',
          ),
          h(
            'button',
            {
              class: 'btn ghost small',
              type: 'button',
              onclick: () => {
                s.confirmDelete = false;
                renderDetail();
              },
            },
            'Manter',
          ),
        ]
      : [
          h(
            'button',
            {
              class: 'btn accent',
              type: 'button',
              disabled: !canRun() || !store.db,
              onclick: async (event) => {
                event.currentTarget.disabled = true;
                try {
                  const previous = s.analyses.find((a) => a.status === 'done' && a.result);
                  s.analysisId = await startAnalysis(company, previous);
                } catch (e) {
                  s.notice = e?.code ? dbMessage(e) : e.message;
                }
                renderDetail();
              },
            },
            s.analyses.some((a) => a.status === 'done')
              ? 'Investigar de novo'
              : 'Investigar com o Claude',
          ),
          ...relationshipActions(company),
          h(
            'button',
            {
              class: 'btn ghost small',
              type: 'button',
              disabled: busy && engine.run.context?.companyId === company.id,
              onclick: () => openForm('edit', company),
            },
            'Editar',
          ),
          h(
            'button',
            {
              class: 'btn ghost small',
              type: 'button',
              disabled: busy && engine.run.context?.companyId === company.id,
              onclick: () => {
                s.confirmDelete = true;
                renderDetail();
              },
            },
            'Excluir',
          ),
          reason ? h('span', { class: 'muted small' }, reason) : null,
        ];
    return h(
      'div',
      { class: 'head' },
      h(
        'h1',
        {},
        company.name,
        company.isDemo
          ? h(
              'span',
              { class: 'badge demo', style: 'margin-left:8px; vertical-align: middle' },
              'DEMO',
            )
          : null,
      ),
      h(
        'div',
        { class: 'meta' },
        company.website
          ? link(company.website, company.website.replace(/^https?:\/\//, ''))
          : h('span', {}, 'site não informado'),
        company.city ? h('span', {}, company.city) : null,
        company.sector ? h('span', {}, company.sector) : null,
        company.lastAnalysisAt
          ? h('span', {}, `última análise ${formatWhen(company.lastAnalysisAt)}`)
          : null,
      ),
      company.notes ? h('p', { class: 'small muted' }, `Observações: ${company.notes}`) : null,
      h('div', { class: 'actions' }, actions),
    );
  }

  /**
   * Contato retido: a investigação achou pedido de não contato ou restrição. Você confirma
   * ("Não contatar") ou libera dizendo por que a leitura está errada; até lá nada é preparado.
   */
  function holdBox(company, hold) {
    const reason = textInput('reason', '', { maxlength: 300 });
    const error = h('p', { class: 'small', role: 'alert' });
    const act = async (action) => {
      try {
        s.notice = '';
        await resolveContactHold(company.id, { action, reason: reason.value });
        renderDetail();
      } catch (e) {
        error.textContent = e?.code ? dbMessage(e) : e.message;
        if (action === 'release') reason.focus();
      }
    };
    return h(
      'section',
      { class: 'box bad stack', 'aria-labelledby': 'hold-title' },
      h('h3', { id: 'hold-title' }, 'Contato retido'),
      h('p', {}, holdText(hold)),
      h(
        'div',
        { class: 'actions-row' },
        h(
          'button',
          { class: 'btn small accent', type: 'button', onclick: () => act('suppress') },
          'Registrar "Não contatar"',
        ),
      ),
      formField('Ou libere o contato: por que a leitura está errada?', reason, {
        hint: 'Por exemplo: o pedido é de outra empresa com nome parecido. Fica registrado no histórico.',
      }),
      h(
        'div',
        { class: 'actions-row' },
        h(
          'button',
          { class: 'btn small ghost', type: 'button', onclick: () => act('release') },
          'Liberar o contato',
        ),
      ),
      error,
    );
  }

  /** Conversas (A4): abordagem, oportunidade aberta e "Não contatar". */
  function relationshipActions(company) {
    if (!store.db || !store.rel.ready) return [];
    const sup = activeSuppression(company.id);
    if (sup) return [h('span', { class: 'badge danger' }, 'Não contatar')];
    if (contactHoldOf(company.id)) return [h('span', { class: 'badge danger' }, 'Contato retido')];
    const open = openOpportunityFor(company.id);
    const done = s.analyses.some((a) => a.status === 'done' && a.result);
    return [
      done
        ? h(
            'a',
            { class: 'btn small', href: hrefFor('abordagem', company.id) },
            'Preparar abordagem',
          )
        : null,
      open
        ? h(
            'a',
            { class: 'btn small ghost', href: hrefFor('oportunidade', open.id) },
            'Ver a oportunidade',
          )
        : h(
            'button',
            {
              class: 'btn ghost small',
              type: 'button',
              onclick: async () => {
                try {
                  const id = await openOpportunity(company.id);
                  location.hash = hrefFor('oportunidade', id);
                } catch (e) {
                  s.notice = e?.code ? dbMessage(e) : e.message;
                  renderDetail();
                }
              },
            },
            'Abrir oportunidade',
          ),
    ].filter(Boolean);
  }

  function brandView(company) {
    return brandSection(company, {
      brands: s.brands,
      ready: s.brandsState === 'ready',
      brandId: s.brandId,
      images: s.brandImages,
      rerender: renderDetail,
      onSelect: (id) => {
        s.brandId = id;
        renderDetail();
      },
      onStart: async () => {
        try {
          s.brandId = await startBrandAudit(company);
        } catch (e) {
          s.notice = e?.code ? dbMessage(e) : e.message;
        }
        renderDetail();
      },
    });
  }

  /** Andamento da captura sem redesenhar o dossiê (as imagens ficam paradas). */
  function updateBrandProgress() {
    const elapsed = $('#brand-elapsed', detail);
    if (elapsed && activeBrand.startedAt)
      elapsed.textContent = formatDuration(Date.now() - activeBrand.startedAt) || '0 s';
    const ol = $('#brand-log', detail);
    const run = engine.run?.context?.kind === 'marca' ? engine.run : null;
    if (!ol || !run || ol.childElementCount === Math.min(8, run.log.length)) return;
    ol.replaceChildren(
      ...run.log
        .slice(-8)
        .map((item) =>
          h('li', {}, h('span', { class: 'muted num' }, item.time), h('span', {}, item.text)),
        ),
    );
  }

  function runPanel() {
    return h(
      'section',
      { class: 'run', 'aria-label': 'Investigação em andamento' },
      h(
        'div',
        { class: 'row' },
        h('span', { class: 'spinner', 'aria-hidden': 'true' }),
        h('h2', {}, 'Investigando com o Claude Code'),
        h('span', { id: 'run-stats', class: 'muted small num' }),
        h(
          'button',
          { class: 'btn ghost small', type: 'button', onclick: cancelAnalysis },
          'Cancelar',
        ),
      ),
      h('ol', { id: 'run-log', 'aria-live': 'polite' }),
    );
  }

  function updateRunPanel() {
    const run = engine.run;
    const stats = $('#run-stats', detail);
    const ol = $('#run-log', detail);
    if (!run || !stats || !ol) return;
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

  function historyView(analyses, current, liveId) {
    const verdictOf = (a) =>
      a.status === 'done'
        ? PROSPECT_DECISION_LABELS[a.result?.strategic?.qualification?.decision] ||
          VERDICTS[a.result?.thesis?.verdict]?.label ||
          'pronta'
        : a.status === 'running'
          ? a.id === liveId
            ? 'em andamento'
            : 'interrompida'
          : a.status === 'canceled'
            ? 'cancelada'
            : 'falhou';
    return h(
      'details',
      { open: analyses.length > 1 },
      h('summary', {}, `Histórico de análises (${analyses.length})`),
      h(
        'div',
        { class: 'history' },
        analyses.map((a) =>
          h(
            'button',
            {
              type: 'button',
              'aria-current': current?.id === a.id ? 'true' : 'false',
              onclick: () => {
                s.analysisId = a.id;
                renderDetail();
                detail.scrollIntoView({ block: 'start' });
              },
            },
            h('span', { class: 'num' }, formatWhen(a.createdAt)),
            h('span', { class: 'muted small' }, verdictOf(a)),
          ),
        ),
      ),
    );
  }

  // -------------------------------------------------------------------------------------------
  const offs = [
    bus.on('companies', () => {
      renderSide();
      renderDetail();
    }),
    bus.on('engine', () => {
      renderSide();
      renderDetail();
    }),
    bus.on('analysis', () => {
      renderSide();
      renderDetail();
    }),
    bus.on('run', () => {
      if (engine.run?.context?.companyId !== s.selectedId) return;
      if (engine.run.context.kind === 'marca') updateBrandProgress();
      else if (engine.run.task === 'analise') updateRunPanel();
    }),
    bus.on('brand', () => renderDetail()),
    bus.on('relationship', (key) => {
      if (s.selectedId && (key === 'opportunities' || key === 'suppressions')) renderDetail();
    }),
  ];
  subscribeAnalyses();
  subscribeBrands();
  renderSide();
  renderDetail();
  const brandTimer = setInterval(() => {
    if (activeBrand.companyId && activeBrand.companyId === s.selectedId) updateBrandProgress();
  }, 1000);

  return {
    update(next) {
      if (next.name === 'empresa') select(next.param);
      else select(null);
    },
    destroy() {
      offs.forEach((off) => off());
      stopAnalyses?.();
      stopBrands?.();
      clearInterval(brandTimer);
    },
  };
}

/** Atalho para outras telas: link para o dossiê de uma empresa. */
export const companyHref = (id) => hrefFor('empresa', id);
export { activeAnalysis };
