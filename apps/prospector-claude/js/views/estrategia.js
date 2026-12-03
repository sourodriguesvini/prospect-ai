// Estratégia (A3): visão geral com a prontidão, ofertas (conteúdo, rubrica, modelo de score,
// ICPs), voz da agência e cases. Rotas: #estrategia, #oferta-nova, #oferta-<id>,
// #oferta-editar-<id>, #rubrica-<id>, #score-<id>, #icp-novo-<oferta>, #icp-<id>, #voz, #cases,
// #case-novo, #case-<id>. Textos e regras como no Prospector (configuracoes/estrategia).
import { formatWhen, h, plural } from '../lib/dom.js';
import {
  area,
  blocks,
  brlToCents,
  centsToBrl,
  checkedValues,
  checks,
  field,
  formBox,
  formatBrl,
  input,
  intOrNull,
  joinBlocks,
  lines,
  municipalityText,
  onSubmit,
  parseMunicipality,
  select,
  showErrors,
} from '../lib/forms.js';
import { store } from '../lib/store.js';
import {
  ICP_STATUS_LABELS,
  STATUS_LABELS,
  STATUS_TONES,
  UNCHANGED,
  activationIssuesOf,
  archiveCase,
  caseById,
  changeIcpStatus,
  changeOfferStatus,
  createCase,
  createIcp,
  createOffer,
  icpActivationProblems,
  icpById,
  icpName,
  offerById,
  offerName,
  onStrategy,
  readiness,
  saveRubric,
  saveScoringModel,
  saveVoiceGuide,
  updateCase,
  updateIcp,
  updateOffer,
  versionsOf,
  voiceGuide,
} from '../services/strategy.js';
import {
  badge,
  card,
  confirmButton,
  draftNotice,
  emptyState,
  flash,
  go,
  loading,
  pageHead,
  takeFlash,
  versionHistory,
} from '../ui/parts.js';
import { readinessPanels } from '../ui/readiness.js';
import { DRAFT_BRANDING_RUBRIC, DRAFT_SCORING_MODEL, UF, WEIGHT_TOTAL } from '../vendor/dominio.js';

const ASSET_LABELS = {
  site_desktop: 'Site no computador',
  site_mobile: 'Site no celular',
  logo: 'Logotipo',
  favicon: 'Favicon',
  og_image: 'Imagem de compartilhamento',
  social_grid: 'Grade das redes sociais',
};

const DIMENSIONS = [
  ['fit', 'Adequação', 'A empresa é do perfil que a oferta atende?'],
  ['need', 'Necessidade', 'Há evidência do problema que a oferta resolve?'],
  ['signal', 'Sinal', 'Algo recente indica momento de mudança?'],
  ['capacity', 'Capacidade', 'A empresa consegue contratar e pagar?'],
  ['timing', 'Momento', 'É a hora certa de falar com ela?'],
];

const THRESHOLDS = [
  ['pursuePriority', 'Abordar agora: prioridade mínima', ''],
  ['prepareAccessPotential', 'Preparar acesso: potencial mínimo', ''],
  [
    'discardPotential',
    'Descartar: potencial abaixo de',
    'Precisa ser menor que os dois limiares acima.',
  ],
  [
    'minEvidenceCoverage',
    'Cobertura mínima de evidência (%)',
    'Abaixo disso a recomendação é "Sem base suficiente".',
  ],
];

const SIZE_LABELS = [
  ['me', 'ME'],
  ['epp', 'EPP'],
  ['demais', 'Demais'],
];

const statusBadge = (status, labels = STATUS_LABELS) =>
  badge(labels[status] || status, STATUS_TONES[status]);
const versionBadge = (v) => (v ? badge(`v${v}`) : null);

export function mount(root, route) {
  const s = { route, notice: null, dirty: false };
  root.addEventListener('input', () => (s.dirty = true));
  root.addEventListener('change', () => (s.dirty = true));

  const render = () => {
    s.dirty = false;
    const flashBox = takeFlash();
    if (flashBox) s.notice = flashBox;
    if (!store.db) {
      root.replaceChildren(
        pageHead({ title: 'Estratégia' }),
        h(
          'div',
          { class: 'box warn' },
          'Abra o app pelo claude.ai para ler e salvar a estratégia.',
        ),
      );
      return;
    }
    if (!store.strategy.ready) {
      root.replaceChildren(pageHead({ title: 'Estratégia' }), loading());
      return;
    }
    const screen = SCREENS[s.route.name] || overview;
    root.replaceChildren(...screen(s, render).filter(Boolean));
  };

  const offs = [onStrategy(() => !s.dirty && render())];
  render();
  return {
    update(next) {
      s.route = next;
      s.notice = null;
      render();
      window.scrollTo({ top: 0 });
    },
    destroy: () => offs.forEach((off) => off()),
  };
}

/** Depois de salvar e continuar na mesma tela. */
function saved(s, render, text) {
  s.notice = h('div', { class: 'box ok', role: 'status' }, text);
  render();
}

const notice = (s) => s.notice;

// ---------------------------------------------------------------------------------------------
// Visão geral
// ---------------------------------------------------------------------------------------------

function overview(s) {
  const st = store.strategy;
  const offers = st.offers;
  const voice = voiceGuide();
  const cases = st.cases.filter((c) => !c.isDemo && !c.archivedAt);
  const citable = cases.filter((c) => c.publicOk).length;
  const lia = readiness().approach.items.find((i) => i.code === 'lia_approved');
  return [
    pageHead({
      title: 'Estratégia',
      sub: 'Ofertas, rubricas, modelo de score, ICP, voz da agência e cases. Tudo é versionado: editar cria uma nova versão, e a anterior continua valendo para as avaliações que a usaram.',
    }),
    notice(s),
    card(
      'Prontidão',
      {
        desc: 'O que falta para a pesquisa comparar empresas com o seu cliente ideal e para preparar abordagens. Dados de demonstração e itens arquivados não contam.',
      },
      readinessPanels(),
    ),
    card(
      'Ofertas',
      {
        desc: 'Cada oferta tem a própria rubrica, modelo de score e ICPs.',
        actions: [h('a', { class: 'btn accent small', href: '#oferta-nova' }, 'Nova oferta')],
      },
      offers.length
        ? h(
            'ul',
            { class: 'rows' },
            offers.map((o) =>
              h(
                'li',
                {},
                h(
                  'a',
                  { class: 'row-item', href: `#oferta-${o.id}` },
                  h(
                    'span',
                    { class: 'main' },
                    h('span', { class: 'title' }, offerName(o)),
                    h(
                      'span',
                      { class: 'sub' },
                      [
                        o.current?.content?.description?.slice(0, 120),
                        `atualizada em ${formatWhen(o.updatedAt)}`,
                      ]
                        .filter(Boolean)
                        .join(' · '),
                    ),
                  ),
                  versionBadge(o.current?.version),
                  statusBadge(o.status),
                  o.isDemo ? badge('DEMO', 'demo') : null,
                ),
              ),
            ),
          )
        : emptyState(
            'Nenhuma oferta ainda.',
            'Comece descrevendo o que a agência vende, para quem e por quanto.',
          ),
    ),
    h(
      'div',
      { class: 'tiles' },
      h(
        'a',
        { class: 'tile', href: '#voz' },
        h('strong', {}, 'Voz da agência'),
        h(
          'span',
          { class: 'small muted' },
          voice ? `Versão ${voice.version} salva.` : 'Ainda não descrita.',
        ),
      ),
      h(
        'a',
        { class: 'tile', href: '#cases' },
        h('strong', {}, 'Cases'),
        h(
          'span',
          { class: 'small muted' },
          `${plural(cases.length, 'case', 'cases')}, ${citable} ${citable === 1 ? 'citável' : 'citáveis'}`,
        ),
      ),
      h(
        'a',
        { class: 'tile', href: '#conformidade' },
        h('strong', {}, 'Conformidade: LIA e opt-out'),
        h('span', { class: 'small muted' }, lia?.detail || ''),
      ),
    ),
  ];
}

// ---------------------------------------------------------------------------------------------
// Oferta
// ---------------------------------------------------------------------------------------------

function offerForm(content, submitLabel, onSave, cancelHref) {
  const c = content || {};
  const form = h(
    'form',
    { class: 'form', novalidate: true },
    formBox(),
    field('Nome da oferta', input('name', c.name, { maxlength: 120, required: true }), {
      required: true,
    }),
    field('Descrição', area('description', c.description, { maxlength: 2000, rows: 3 }), {
      hint: 'Em uma ou duas frases, o que a agência entrega.',
    }),
    field('Problemas que resolve', area('problems', (c.problems || []).join('\n'), { rows: 4 }), {
      hint: 'Um item por linha. Ex.: Marca desatualizada em relação ao serviço',
    }),
    field(
      'Sinais de necessidade',
      area('needSignals', (c.needSignals || []).join('\n'), { rows: 4 }),
      {
        hint: 'Um item por linha. O que, visto de fora, indica que a empresa precisa disso.',
      },
    ),
    field(
      'Desqualificadores',
      area('disqualifiers', (c.disqualifiers || []).join('\n'), { rows: 3 }),
      {
        hint: 'Um item por linha. Quando NÃO vale abordar.',
      },
    ),
    field('Entregáveis', area('deliverables', (c.deliverables || []).join('\n'), { rows: 3 }), {
      hint: 'Um item por linha.',
    }),
    field('Propostas de valor', area('valueProps', (c.valueProps || []).join('\n'), { rows: 3 }), {
      hint: 'Um item por linha (até 10).',
    }),
    h(
      'fieldset',
      { class: 'fieldset' },
      h('legend', {}, 'Faixa de investimento (R$)'),
      h(
        'div',
        { class: 'grid-2' },
        field(
          'Mínimo',
          input('priceMin', centsToBrl(c.priceMinCents), {
            inputmode: 'decimal',
            placeholder: '15.000,00',
          }),
          {
            path: 'priceMinCents',
          },
        ),
        field(
          'Máximo',
          input('priceMax', centsToBrl(c.priceMaxCents), {
            inputmode: 'decimal',
            placeholder: '40.000,00',
          }),
          {
            path: 'priceMaxCents',
          },
        ),
      ),
    ),
    h(
      'div',
      { class: 'actions' },
      h('button', { type: 'submit', class: 'btn accent' }, submitLabel),
      h('a', { class: 'btn ghost', href: cancelHref }, 'Cancelar'),
    ),
  );
  onSubmit(form, (fd) =>
    onSave({
      name: fd.get('name'),
      description: fd.get('description'),
      problems: lines(fd.get('problems')),
      needSignals: lines(fd.get('needSignals')),
      disqualifiers: lines(fd.get('disqualifiers')),
      deliverables: lines(fd.get('deliverables')),
      valueProps: lines(fd.get('valueProps')),
      priceMinCents: brlToCents(fd.get('priceMin')),
      priceMaxCents: brlToCents(fd.get('priceMax')),
    }),
  );
  return form;
}

function newOffer() {
  return [
    pageHead({
      back: ['#estrategia', 'Estratégia'],
      title: 'Nova oferta',
      sub: 'A oferta nasce em rascunho. Para ativá-la, complete problemas, sinais, desqualificadores, entregáveis e faixa de investimento, e salve a rubrica e o modelo de score.',
    }),
    card(
      'Conteúdo',
      {},
      offerForm(
        null,
        'Criar oferta',
        async (raw) => {
          const id = await createOffer(raw);
          flash('Oferta criada em rascunho (v1).');
          go(`#oferta-${id}`);
        },
        '#estrategia',
      ),
    ),
  ];
}

function missingOffer() {
  return [
    pageHead({ back: ['#estrategia', 'Estratégia'], title: 'Oferta não encontrada' }),
    emptyState(
      'Esta oferta não existe mais ou o endereço está errado.',
      '',
      h('a', { class: 'btn small', href: '#estrategia' }, 'Voltar para a Estratégia'),
    ),
  ];
}

function editOffer(s) {
  const offer = offerById(s.route.param);
  if (!offer) return missingOffer();
  const n = offer.current?.version || 0;
  return [
    pageHead({
      back: [`#oferta-${offer.id}`, offerName(offer)],
      title: 'Editar oferta',
      sub: `Salvar cria a versão ${n + 1}; a versão ${n} continua igual para quem a usou. Sem mudanças, nada é salvo.`,
    }),
    card(
      'Conteúdo',
      {},
      offerForm(
        offer.current?.content,
        'Salvar nova versão',
        async (raw) => {
          const result = await updateOffer(offer.id, raw);
          if (!result.changed) return UNCHANGED;
          flash(`Oferta salva como v${result.version}.`);
          go(`#oferta-${offer.id}`);
        },
        `#oferta-${offer.id}`,
      ),
    ),
  ];
}

function listBlock(title, items) {
  return h(
    'div',
    { class: 'pair-block' },
    h('h3', {}, title),
    items?.length
      ? h(
          'ul',
          { class: 'd-reasons' },
          items.map((i) => h('li', {}, i)),
        )
      : h('p', { class: 'muted small' }, 'Não informado.'),
  );
}

function statusActions(current, transitions, act) {
  return transitions[current].map(([to, label, primary]) =>
    h(
      'button',
      {
        type: 'button',
        class: `btn small ${primary ? 'accent' : ''}`,
        onclick: (e) => act(to, e.currentTarget),
      },
      label,
    ),
  );
}

const OFFER_TRANSITIONS = {
  draft: [
    ['active', 'Ativar oferta', true],
    ['archived', 'Arquivar'],
  ],
  active: [
    ['draft', 'Voltar para rascunho'],
    ['archived', 'Arquivar'],
  ],
  archived: [['draft', 'Reabrir como rascunho']],
};

const ICP_TRANSITIONS = {
  draft: [
    ['active', 'Ativar ICP', true],
    ['archived', 'Arquivar'],
  ],
  active: [
    ['draft', 'Pausar'],
    ['archived', 'Arquivar'],
  ],
  archived: [['draft', 'Reabrir como rascunho']],
};

function offerDetail(s, render) {
  const offer = offerById(s.route.param);
  if (!offer) return missingOffer();
  const c = offer.current?.content || {};
  const issues = offer.status === 'draft' ? activationIssuesOf(offer) : [];
  const statusBox = h('div', { class: 'form-box', 'aria-live': 'polite' });
  const act = async (to, button) => {
    button.disabled = true;
    try {
      await changeOfferStatus(offer.id, to);
      saved(s, render, `Status: ${STATUS_LABELS[to]}.`);
    } catch (error) {
      button.disabled = false;
      showErrors(statusBox.parentElement, error);
    }
  };
  const icps = store.strategy.icps.filter((p) => p.offerId === offer.id);
  const rubric = offer.rubric;
  const scoring = offer.scoring;
  return [
    pageHead({
      back: ['#estrategia', 'Estratégia'],
      title: offerName(offer),
      badges: [
        statusBadge(offer.status),
        versionBadge(offer.current?.version),
        offer.isDemo ? badge('DEMO', 'demo') : null,
      ],
      sub: c.description || '',
      actions:
        offer.status !== 'archived'
          ? [h('a', { class: 'btn small', href: `#oferta-editar-${offer.id}` }, 'Editar oferta')]
          : [],
    }),
    notice(s),
    card(
      'Status',
      { desc: 'Só ofertas ativas entram na descoberta e na prontidão.' },
      h(
        'div',
        {},
        statusBox,
        issues.length
          ? h(
              'div',
              { class: 'box warn' },
              h('p', {}, 'Para ativar, falta:'),
              h(
                'ul',
                {},
                issues.map((i) => h('li', {}, i)),
              ),
            )
          : null,
        h('div', { class: 'actions-row' }, statusActions(offer.status, OFFER_TRANSITIONS, act)),
      ),
    ),
    card(
      'Conteúdo',
      { desc: `Versão ${offer.current?.version || 0}` },
      h(
        'div',
        { class: 'grid-2' },
        listBlock('Problemas que resolve', c.problems),
        listBlock('Sinais de necessidade', c.needSignals),
        listBlock('Desqualificadores', c.disqualifiers),
        listBlock('Entregáveis', c.deliverables),
        listBlock('Propostas de valor', c.valueProps),
        h(
          'div',
          { class: 'pair-block' },
          h('h3', {}, 'Faixa de investimento'),
          c.priceMinCents != null && c.priceMaxCents != null
            ? h('p', {}, `${formatBrl(c.priceMinCents)} a ${formatBrl(c.priceMaxCents)}`)
            : h('p', { class: 'muted small' }, 'Não informada.'),
        ),
      ),
    ),
    h(
      'div',
      { class: 'grid-2' },
      card(
        'Rubrica de auditoria visual',
        {
          desc: rubric ? `Versão ${rubric.version}, escala de 1 a 5.` : '',
          actions:
            offer.status !== 'archived'
              ? [
                  h(
                    'a',
                    { class: 'btn small', href: `#rubrica-${offer.id}` },
                    rubric ? 'Editar rubrica' : 'Criar rubrica',
                  ),
                ]
              : [],
        },
        rubric
          ? h(
              'ul',
              { class: 'rows' },
              rubric.content.criteria.map((cr) =>
                h(
                  'li',
                  {},
                  h(
                    'div',
                    { class: 'row-item' },
                    h(
                      'span',
                      { class: 'main' },
                      h('span', { class: 'title' }, cr.label),
                      h('span', { class: 'sub' }, cr.description),
                    ),
                    badge(`peso ${cr.weight}`),
                  ),
                ),
              ),
            )
          : h(
              'p',
              { class: 'muted small' },
              'Ainda sem rubrica. Ao abrir, ela vem preenchida com o padrão de branding; revise e salve.',
            ),
        h(
          'p',
          { class: 'small muted' },
          'A rubrica conta para a prontidão e é a régua da auditoria visual da marca (Empresas, seção Marca e site): cada critério vira uma nota com observação.',
        ),
      ),
      card(
        'Modelo de score',
        {
          desc: scoring ? `Versão ${scoring.version}` : '',
          actions:
            offer.status !== 'archived'
              ? [
                  h(
                    'a',
                    { class: 'btn small', href: `#score-${offer.id}` },
                    scoring ? 'Editar modelo' : 'Criar modelo',
                  ),
                ]
              : [],
        },
        scoring
          ? h(
              'div',
              {},
              h(
                'dl',
                { class: 'pairs' },
                DIMENSIONS.map(([k, label]) =>
                  h(
                    'div',
                    { class: 'pair' },
                    h('dt', {}, label),
                    h('dd', {}, `${scoring.content.weights[k]}`),
                  ),
                ),
              ),
              h(
                'dl',
                { class: 'pairs' },
                THRESHOLDS.map(([k, label]) =>
                  h(
                    'div',
                    { class: 'pair' },
                    h('dt', {}, label),
                    h('dd', {}, `${scoring.content.thresholds[k]}`),
                  ),
                ),
              ),
            )
          : h(
              'p',
              { class: 'muted small' },
              'Ainda sem modelo. Ao abrir, ele vem preenchido com os pesos da metodologia comercial; revise e salve.',
            ),
        h(
          'p',
          { class: 'small muted' },
          'Os pesos de adequação, sinal, capacidade e momento entram na triagem do Descobrir quando esta oferta orienta a pesquisa.',
        ),
      ),
    ),
    card(
      'Perfis de cliente ideal (ICP)',
      {
        desc: 'Quem a descoberta deve buscar para esta oferta, e quem fica de fora.',
        actions:
          offer.status !== 'archived'
            ? [h('a', { class: 'btn small', href: `#icp-novo-${offer.id}` }, 'Novo ICP')]
            : [],
      },
      icps.length
        ? h(
            'ul',
            { class: 'rows' },
            icps.map((p) =>
              h(
                'li',
                {},
                h(
                  'a',
                  { class: 'row-item', href: `#icp-${p.id}` },
                  h(
                    'span',
                    { class: 'main' },
                    h('span', { class: 'title' }, icpName(p)),
                    h('span', { class: 'sub' }, p.current?.content?.description || ''),
                  ),
                  versionBadge(p.current?.version),
                  statusBadge(p.status, ICP_STATUS_LABELS),
                ),
              ),
            ),
          )
        : h('p', { class: 'muted small' }, 'Nenhum ICP ainda.'),
    ),
    versionHistory(
      'Histórico da oferta',
      'Versões salvas nunca mudam; avaliações registram a versão que usaram.',
      () => versionsOf(`ofertas/${offer.id}/versoes`, 'oferta'),
    ),
  ];
}

// ---------------------------------------------------------------------------------------------
// Rubrica
// ---------------------------------------------------------------------------------------------

function keyFrom(label) {
  let key = String(label || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
  if (/^\d/.test(key)) key = `c_${key}`.slice(0, 40);
  return key;
}

function rubricEditor(s) {
  const offer = offerById(s.route.param);
  if (!offer) return missingOffer();
  const savedKeys = new Set((offer.rubric?.content.criteria || []).map((c) => c.key));
  const criteria = structuredClone(
    offer.rubric?.content.criteria || DRAFT_BRANDING_RUBRIC.criteria,
  );
  const list = h('div', { class: 'criteria' });
  const sumEl = h('span', {});
  const form = h('form', { class: 'form', novalidate: true });

  const collect = () =>
    [...list.querySelectorAll('.criterion')].map((row, i) => ({
      key: row.querySelector('[name="key"]').value.trim(),
      label: row.querySelector('[name="label"]').value,
      description: row.querySelector('[name="description"]').value,
      weight: intOrNull(row.querySelector('[name="weight"]').value) ?? Number.NaN,
      evidenceRequired: checkedValues(row, `evidence-${i}`),
    }));

  const updateSum = () => {
    const total = collect().reduce((a, c) => a + (Number.isFinite(c.weight) ? c.weight : 0), 0);
    const diff = WEIGHT_TOTAL - total;
    sumEl.replaceChildren(
      'Soma dos pesos: ',
      h('strong', {}, String(total)),
      ` de ${WEIGHT_TOTAL}`,
      diff ? ` (${diff > 0 ? `faltam ${diff}` : `sobram ${-diff}`})` : '',
    );
    sumEl.className = diff ? 'sum warn' : 'sum ok';
  };

  const draw = () => {
    list.replaceChildren(
      ...criteria.map((c, i) => {
        const locked = savedKeys.has(c.key);
        const label = input('label', c.label, { maxlength: 80 });
        const key = input('key', c.key, { maxlength: 40, readonly: locked ? true : null });
        label.addEventListener('blur', () => {
          if (!locked && !key.value.trim()) key.value = keyFrom(label.value);
        });
        return h(
          'fieldset',
          { class: 'fieldset criterion' },
          h('legend', {}, `Critério ${i + 1} — ${c.label || 'sem nome'}`),
          h(
            'div',
            { class: 'grid-2' },
            field('Nome', label, { path: `criteria.${i}.label` }),
            field('Identificador', key, {
              path: `criteria.${i}.key`,
              hint: locked
                ? 'Já salvo: não muda mais, porque as auditorias usam este nome.'
                : 'Fica fixo depois de salvo; as auditorias usam este nome.',
            }),
          ),
          field(
            'Peso',
            input('weight', String(c.weight ?? ''), {
              type: 'number',
              min: 0,
              max: 100,
              step: 1,
              inputmode: 'numeric',
            }),
            {
              path: `criteria.${i}.weight`,
            },
          ),
          field('O que observar', area('description', c.description, { maxlength: 600, rows: 2 }), {
            path: `criteria.${i}.description`,
          }),
          field(
            'Evidências exigidas',
            checks(`evidence-${i}`, Object.entries(ASSET_LABELS), c.evidenceRequired || [], {
              columns: 3,
            }),
            {
              path: `criteria.${i}.evidenceRequired`,
            },
          ),
          h(
            'div',
            { class: 'actions-row' },
            h(
              'button',
              {
                type: 'button',
                class: 'btn small ghost',
                disabled: criteria.length <= 1 ? true : null,
                onclick: () => {
                  criteria.splice(0, criteria.length, ...collect());
                  criteria.splice(i, 1);
                  draw();
                },
              },
              'Remover',
            ),
          ),
        );
      }),
    );
    updateSum();
  };

  form.addEventListener('input', updateSum);
  form.append(
    formBox(),
    list,
    h(
      'button',
      {
        type: 'button',
        class: 'btn small',
        onclick: () => {
          if (criteria.length >= 15) return;
          criteria.splice(0, criteria.length, ...collect());
          criteria.push({ key: '', label: '', description: '', weight: 0, evidenceRequired: [] });
          draw();
        },
      },
      'Adicionar critério',
    ),
    h(
      'div',
      { class: 'sticky-bar' },
      sumEl,
      h('a', { class: 'btn ghost', href: `#oferta-${offer.id}` }, 'Cancelar'),
      h('button', { type: 'submit', class: 'btn accent' }, 'Salvar rubrica'),
    ),
  );
  draw();
  onSubmit(form, async () => {
    const result = await saveRubric(offer.id, { criteria: collect() });
    if (!result.changed) return UNCHANGED;
    flash(`Rubrica salva como v${result.version}.`);
    go(`#oferta-${offer.id}`);
  });

  return [
    pageHead({
      back: [`#oferta-${offer.id}`, offerName(offer)],
      title: 'Rubrica de auditoria visual',
      sub: `${offerName(offer)}: critérios que o auditor visual pontua de 1 a 5, com pesos que somam 100. Salvar cria uma nova versão.`,
    }),
    offer.rubric
      ? null
      : draftNotice(
          'Critérios e pesos abaixo são o padrão do Prospector para branding, ainda sem calibração com resultados reais. Ajuste ao seu método; nada foi salvo ainda.',
        ),
    card('Critérios', {}, form),
    versionHistory('Versões da rubrica', '', () =>
      versionsOf(`ofertas/${offer.id}/versoes`, 'rubrica'),
    ),
  ];
}

// ---------------------------------------------------------------------------------------------
// Modelo de score
// ---------------------------------------------------------------------------------------------

function scoringEditor(s) {
  const offer = offerById(s.route.param);
  if (!offer) return missingOffer();
  const content = offer.scoring?.content || DRAFT_SCORING_MODEL;
  const sumEl = h('p', { class: 'sum' });
  const form = h(
    'form',
    { class: 'form', novalidate: true },
    formBox(),
    h(
      'fieldset',
      { class: 'fieldset' },
      h('legend', {}, 'Pesos das dimensões'),
      h(
        'p',
        { class: 'small muted' },
        'Potencial = soma de peso × nota de cada dimensão. Use inteiros; o total precisa ser 100.',
      ),
      h(
        'div',
        { class: 'grid-2' },
        DIMENSIONS.map(([k, label, hint]) =>
          field(
            label,
            input(`w-${k}`, String(content.weights[k]), {
              type: 'number',
              min: 0,
              max: 100,
              step: 1,
            }),
            {
              path: `weights.${k}`,
              hint,
            },
          ),
        ),
      ),
      sumEl,
    ),
    h(
      'fieldset',
      { class: 'fieldset' },
      h('legend', {}, 'Limiares das recomendações'),
      h(
        'div',
        { class: 'grid-2' },
        THRESHOLDS.map(([k, label, hint]) =>
          field(
            label,
            input(`t-${k}`, String(content.thresholds[k]), {
              type: 'number',
              min: 0,
              max: 100,
              step: 1,
            }),
            {
              path: `thresholds.${k}`,
              hint,
            },
          ),
        ),
      ),
    ),
    h(
      'div',
      { class: 'actions' },
      h('button', { type: 'submit', class: 'btn accent' }, 'Salvar modelo de score'),
      h('a', { class: 'btn ghost', href: `#oferta-${offer.id}` }, 'Cancelar'),
    ),
  );
  const read = (fd) => ({
    weights: Object.fromEntries(
      DIMENSIONS.map(([k]) => [k, intOrNull(fd.get(`w-${k}`)) ?? Number.NaN]),
    ),
    thresholds: Object.fromEntries(
      THRESHOLDS.map(([k]) => [k, intOrNull(fd.get(`t-${k}`)) ?? Number.NaN]),
    ),
  });
  const updateSum = () => {
    const w = read(new FormData(form)).weights;
    const total = Object.values(w).reduce((a, n) => a + (Number.isFinite(n) ? n : 0), 0);
    sumEl.textContent = `Soma dos pesos: ${total} de ${WEIGHT_TOTAL}`;
    sumEl.className = total === WEIGHT_TOTAL ? 'sum ok' : 'sum warn';
  };
  form.addEventListener('input', updateSum);
  updateSum();
  onSubmit(form, async (fd) => {
    const result = await saveScoringModel(offer.id, read(fd));
    if (!result.changed) return UNCHANGED;
    flash(`Modelo de score salvo como v${result.version}.`);
    go(`#oferta-${offer.id}`);
  });
  return [
    pageHead({
      back: [`#oferta-${offer.id}`, offerName(offer)],
      title: 'Modelo de score',
      sub: `${offerName(offer)}: pesos das dimensões e limiares das recomendações (metodologia comercial). Salvar cria uma nova versão.`,
    }),
    offer.scoring
      ? null
      : draftNotice(
          'Pesos e limiares de 70, 70 e 40 (metodologia comercial) e cobertura mínima de 50% são o padrão do Prospector para branding, a calibrar com os resultados reais. Nada foi salvo ainda.',
        ),
    card('Pesos e limiares', {}, form),
    versionHistory('Versões do modelo', '', () =>
      versionsOf(`ofertas/${offer.id}/versoes`, 'score'),
    ),
  ];
}

// ---------------------------------------------------------------------------------------------
// ICP
// ---------------------------------------------------------------------------------------------

function icpForm(content, submitLabel, onSave, cancelHref) {
  const c = content || { filters: {}, exclusions: {} };
  const f = c.filters || {};
  const x = c.exclusions || {};
  const form = h(
    'form',
    { class: 'form', novalidate: true },
    formBox(),
    field('Nome do ICP', input('name', c.name, { maxlength: 120 }), { required: true }),
    field('Descrição', area('description', c.description, { maxlength: 1000, rows: 2 })),
    h(
      'fieldset',
      { class: 'fieldset' },
      h('legend', {}, 'Quem entra'),
      h('p', { class: 'small muted' }, 'Para ativar, informe ao menos um CNAE, UF ou município.'),
      field('CNAEs (subclasse)', area('cnaes', (f.cnaes || []).join('\n'), { rows: 3 }), {
        path: 'filters.cnaes',
        hint: 'Um por linha. Ex.: 8630-5/04',
      }),
      field(
        'Municípios',
        area('municipalities', (f.municipalities || []).map(municipalityText).join('\n'), {
          rows: 3,
        }),
        {
          path: 'filters.municipalities',
          hint: 'Um por linha. Ex.: Curitiba/PR',
        },
      ),
      field(
        'UFs',
        checks(
          'ufs',
          UF.options.map((u) => [u, u]),
          f.ufs || [],
          { columns: 9 },
        ),
        { path: 'filters.ufs' },
      ),
      field(
        'Porte (Receita Federal)',
        checks('sizes', SIZE_LABELS, f.sizes || [], { columns: 3 }),
        {
          path: 'filters.sizes',
          hint: 'MEI fica fora: os dados do MEI são dados de pessoa física.',
        },
      ),
      h(
        'div',
        { class: 'grid-2' },
        field(
          'Idade mínima da empresa (anos)',
          input('minAgeYears', f.minAgeYears ?? '', { type: 'number', min: 0, max: 200 }),
          {
            path: 'filters.minAgeYears',
          },
        ),
        field(
          'Idade máxima da empresa (anos)',
          input('maxAgeYears', f.maxAgeYears ?? '', { type: 'number', min: 0, max: 200 }),
          {
            path: 'filters.maxAgeYears',
          },
        ),
      ),
    ),
    h(
      'fieldset',
      { class: 'fieldset' },
      h('legend', {}, 'Quem fica de fora'),
      field('CNAEs excluídos', area('xcnaes', (x.cnaes || []).join('\n'), { rows: 2 }), {
        path: 'exclusions.cnaes',
        hint: 'Um por linha.',
      }),
      field(
        'Municípios excluídos',
        area('xmunicipalities', (x.municipalities || []).map(municipalityText).join('\n'), {
          rows: 2,
        }),
        {
          path: 'exclusions.municipalities',
          hint: 'Um por linha. Ex.: Colombo/PR',
        },
      ),
      field(
        'Raízes de CNPJ excluídas',
        area('xcnpjRoots', (x.cnpjRoots || []).join('\n'), { rows: 2 }),
        {
          path: 'exclusions.cnpjRoots',
          hint: 'Os 8 primeiros caracteres (clientes atuais, concorrentes). Um por linha.',
        },
      ),
      field('Domínios excluídos', area('xdomains', (x.domains || []).join('\n'), { rows: 2 }), {
        path: 'exclusions.domains',
        hint: 'Um por linha. Ex.: empresa.com.br',
      }),
    ),
    h(
      'div',
      { class: 'actions' },
      h('button', { type: 'submit', class: 'btn accent' }, submitLabel),
      cancelHref ? h('a', { class: 'btn ghost', href: cancelHref }, 'Cancelar') : null,
    ),
  );
  onSubmit(form, (fd) =>
    onSave({
      name: fd.get('name'),
      description: fd.get('description'),
      filters: {
        cnaes: lines(fd.get('cnaes')),
        municipalities: lines(fd.get('municipalities')).map(parseMunicipality),
        ufs: checkedValues(form, 'ufs'),
        sizes: checkedValues(form, 'sizes'),
        minAgeYears: intOrNull(fd.get('minAgeYears')),
        maxAgeYears: intOrNull(fd.get('maxAgeYears')),
      },
      exclusions: {
        cnaes: lines(fd.get('xcnaes')),
        municipalities: lines(fd.get('xmunicipalities')).map(parseMunicipality),
        cnpjRoots: lines(fd.get('xcnpjRoots')),
        domains: lines(fd.get('xdomains')),
      },
    }),
  );
  return form;
}

function newIcp(s) {
  const offer = offerById(s.route.param);
  if (!offer) return missingOffer();
  return [
    pageHead({
      back: [`#oferta-${offer.id}`, offerName(offer)],
      title: 'Novo ICP',
      sub: `Perfil de cliente ideal para "${offerName(offer)}". Nasce em rascunho; ative quando os filtros estiverem certos.`,
    }),
    card(
      'Filtros e exclusões',
      {},
      icpForm(
        null,
        'Criar ICP',
        async (raw) => {
          const id = await createIcp(offer.id, raw);
          flash('ICP criado em rascunho (v1).');
          go(`#icp-${id}`);
        },
        `#oferta-${offer.id}`,
      ),
    ),
  ];
}

function filterList(title, items) {
  return h(
    'div',
    {},
    h('dt', { class: 'small muted' }, title),
    h('dd', {}, items.length ? items.join(', ') : '—'),
  );
}

function icpDetail(s, render) {
  const icp = icpById(s.route.param);
  if (!icp)
    return [
      pageHead({ back: ['#estrategia', 'Estratégia'], title: 'ICP não encontrado' }),
      emptyState('Este ICP não existe mais ou o endereço está errado.'),
    ];
  const offer = offerById(icp.offerId);
  const c = icp.current?.content || { filters: {}, exclusions: {} };
  const f = c.filters;
  const x = c.exclusions;
  const issues = icp.status === 'draft' ? icpActivationProblems(icp) : [];
  const statusWrap = h('div', {}, formBox());
  const act = async (to, button) => {
    button.disabled = true;
    try {
      await changeIcpStatus(icp.id, to);
      saved(s, render, `Status: ${ICP_STATUS_LABELS[to]}.`);
    } catch (error) {
      button.disabled = false;
      showErrors(statusWrap, error);
    }
  };
  const filters = [
    filterList('CNAEs', f.cnaes || []),
    filterList('Municípios', (f.municipalities || []).map(municipalityText)),
    filterList('UFs', f.ufs || []),
    filterList(
      'Porte',
      (f.sizes || []).map((v) => SIZE_LABELS.find(([k]) => k === v)?.[1] || v),
    ),
    filterList(
      'Idade',
      f.minAgeYears != null || f.maxAgeYears != null
        ? [`${f.minAgeYears ?? 0} a ${f.maxAgeYears ?? '∞'} anos`]
        : [],
    ),
  ];
  const anyFilter =
    (f.cnaes || []).length +
      (f.municipalities || []).length +
      (f.ufs || []).length +
      (f.sizes || []).length >
    0;
  const exclusions = [
    filterList('CNAEs', x.cnaes || []),
    filterList('Municípios', (x.municipalities || []).map(municipalityText)),
    filterList('Raízes de CNPJ', x.cnpjRoots || []),
    filterList('Domínios', x.domains || []),
  ];
  const anyExclusion =
    (x.cnaes || []).length +
      (x.municipalities || []).length +
      (x.cnpjRoots || []).length +
      (x.domains || []).length >
    0;
  return [
    pageHead({
      back: offer ? [`#oferta-${offer.id}`, offerName(offer)] : ['#estrategia', 'Estratégia'],
      title: icpName(icp),
      badges: [
        statusBadge(icp.status, ICP_STATUS_LABELS),
        versionBadge(icp.current?.version),
        icp.isDemo ? badge('DEMO', 'demo') : null,
      ],
      sub: c.description || `Perfil de cliente ideal da oferta "${offerName(offer)}".`,
    }),
    notice(s),
    card(
      'Status',
      { desc: 'Só ICPs ativos de ofertas ativas orientam a descoberta.' },
      statusWrap,
      issues.length
        ? h(
            'div',
            { class: 'box warn' },
            h('p', {}, 'Para ativar, falta:'),
            h(
              'ul',
              {},
              issues.map((i) => h('li', {}, i)),
            ),
          )
        : null,
      h('div', { class: 'actions-row' }, statusActions(icp.status, ICP_TRANSITIONS, act)),
    ),
    card(
      'Quem entra e quem fica de fora',
      {},
      h(
        'div',
        { class: 'grid-2' },
        h(
          'div',
          {},
          h('h3', {}, 'Filtros'),
          anyFilter
            ? h('dl', { class: 'pairs' }, filters)
            : h('p', { class: 'muted small' }, 'Sem filtro.'),
        ),
        h(
          'div',
          {},
          h('h3', {}, 'Exclusões'),
          anyExclusion
            ? h('dl', { class: 'pairs' }, exclusions)
            : h('p', { class: 'muted small' }, 'Nenhuma.'),
        ),
      ),
      h(
        'p',
        { class: 'small muted' },
        'No Descobrir valem as UFs, os municípios, o porte e as exclusões por domínio, raiz de CNPJ e município. CNAE e idade ficam para quando houver consulta de CNPJ.',
      ),
    ),
    icp.status === 'archived'
      ? null
      : card(
          'Editar filtros',
          { desc: 'Salvar cria uma nova versão. Sem mudanças, nada é salvo.' },
          icpForm(c, 'Salvar nova versão', async (raw) => {
            const result = await updateIcp(icp.id, raw);
            if (!result.changed) return UNCHANGED;
            saved(s, render, `ICP salvo como v${result.version}.`);
          }),
        ),
    versionHistory('Versões do ICP', '', () => versionsOf(`icps/${icp.id}/versoes`)),
  ];
}

// ---------------------------------------------------------------------------------------------
// Voz da agência
// ---------------------------------------------------------------------------------------------

function voiceScreen(s, render) {
  const voice = voiceGuide();
  const c = voice?.content || {};
  const form = h(
    'form',
    { class: 'form', novalidate: true },
    formBox(),
    field('Resumo da voz', area('summary', c.summary, { maxlength: 1000, rows: 3 }), {
      required: true,
    }),
    field('Princípios', area('principles', (c.principles || []).join('\n'), { rows: 4 }), {
      hint: 'Um item por linha. Ex.: Frases curtas, sem jargão de agência',
    }),
    field('Evitar', area('avoid', (c.avoid || []).join('\n'), { rows: 3 }), {
      hint: 'Um item por linha. Ex.: Elogios genéricos à empresa',
    }),
    field('Exemplos bons', area('goodExamples', joinBlocks(c.goodExamples), { rows: 6 }), {
      hint: 'Separe os exemplos com uma linha só com ---',
    }),
    field('Exemplos ruins', area('badExamples', joinBlocks(c.badExamples), { rows: 4 }), {
      hint: 'Separe com ---. Por enquanto ficam só registrados: o Claude recebe os exemplos bons, não estes.',
    }),
    h(
      'div',
      { class: 'actions' },
      h(
        'button',
        { type: 'submit', class: 'btn accent' },
        voice ? 'Salvar nova versão' : 'Salvar voz',
      ),
      h('a', { class: 'btn ghost', href: '#estrategia' }, 'Cancelar'),
    ),
  );
  onSubmit(form, async (fd) => {
    const result = await saveVoiceGuide({
      summary: fd.get('summary'),
      principles: lines(fd.get('principles')),
      avoid: lines(fd.get('avoid')),
      goodExamples: blocks(fd.get('goodExamples')),
      badExamples: blocks(fd.get('badExamples')),
    });
    if (!result.changed) return UNCHANGED;
    saved(s, render, `Voz salva como v${result.version}.`);
  });
  return [
    pageHead({
      back: ['#estrategia', 'Estratégia'],
      title: 'Voz da agência',
      sub: 'Como a agência fala nas mensagens: princípios, o que evitar e exemplos. O Claude segue esta voz ao escrever as mensagens (Conversas).',
    }),
    notice(s),
    card(
      voice ? `Versão ${voice.version}` : 'Descreva a voz',
      {
        desc: voice ? '' : 'Ainda não descrita. Sem voz definida, as abordagens ficam bloqueadas.',
      },
      form,
    ),
    versionHistory('Versões', '', () => versionsOf('estrategia/voz/versoes')),
  ];
}

// ---------------------------------------------------------------------------------------------
// Cases
// ---------------------------------------------------------------------------------------------

function caseRow(c) {
  const offer = c.offerId ? offerById(c.offerId) : null;
  return h(
    'li',
    {},
    h(
      'a',
      { class: 'row-item', href: `#case-${c.id}` },
      h(
        'span',
        { class: 'main' },
        h('span', { class: 'title' }, c.title),
        h(
          'span',
          { class: 'sub' },
          [c.segment, offer ? offerName(offer) : 'Todas as ofertas'].filter(Boolean).join(' · '),
        ),
      ),
      c.archivedAt
        ? badge('Arquivado')
        : c.publicOk
          ? badge('Citável', 'success')
          : badge('Só uso interno'),
      c.isDemo ? badge('DEMO', 'demo') : null,
    ),
  );
}

function casesScreen(s) {
  const all = store.strategy.cases;
  const active = all.filter((c) => !c.archivedAt);
  const archived = all.filter((c) => c.archivedAt);
  return [
    pageHead({
      back: ['#estrategia', 'Estratégia'],
      title: 'Cases',
      sub: 'Provas de resultado da agência. O Claude só cita o que o cliente autorizou.',
      actions: [h('a', { class: 'btn accent small', href: '#case-novo' }, 'Novo case')],
    }),
    notice(s),
    card(
      'Cases',
      {},
      active.length
        ? h('ul', { class: 'rows' }, active.map(caseRow))
        : emptyState(
            'Nenhum case ainda.',
            'Um case citável fortalece a abordagem, mas não é obrigatório.',
          ),
    ),
    archived.length
      ? card(
          'Arquivados',
          { desc: 'Não aparecem em mensagens nem contam na prontidão.' },
          h('ul', { class: 'rows' }, archived.map(caseRow)),
        )
      : null,
  ];
}

function caseForm(c, submitLabel, onSave) {
  const offers = store.strategy.offers.filter((o) => o.status !== 'archived');
  const publicOk = h('input', {
    type: 'checkbox',
    name: 'publicOk',
    checked: c?.publicOk ? true : null,
  });
  const form = h(
    'form',
    { class: 'form', novalidate: true },
    formBox(),
    field('Título', input('title', c?.title, { maxlength: 120 }), { required: true }),
    field('Segmento do cliente', input('segment', c?.segment, { maxlength: 120 })),
    field(
      'Oferta relacionada',
      select(
        'offerId',
        [
          ['', 'Nenhuma (vale para todas)'],
          ...offers.map((o) => [o.id, `${offerName(o)}${o.isDemo ? ' (demo)' : ''}`]),
        ],
        c?.offerId || '',
      ),
    ),
    field('Resumo', area('summary', c?.summary, { maxlength: 1000, rows: 3 }), { required: true }),
    field('Resultados', area('results', c?.results, { maxlength: 1000, rows: 3 })),
    h(
      'label',
      { class: 'check-item', 'data-path': 'publicOk' },
      publicOk,
      h('span', {}, 'O cliente autorizou citar este case em mensagens'),
    ),
    h(
      'p',
      { class: 'small muted' },
      'Sem autorização registrada, o case fica só para uso interno.',
    ),
    field('Onde está a autorização', input('consentRef', c?.consentRef, { maxlength: 300 }), {
      hint: 'Ex.: e-mail de 03/2026, pasta Contratos. Obrigatório para marcar como citável.',
    }),
    h(
      'div',
      { class: 'actions' },
      h('button', { type: 'submit', class: 'btn accent' }, submitLabel),
      h('a', { class: 'btn ghost', href: '#cases' }, 'Cancelar'),
    ),
  );
  onSubmit(form, (fd) =>
    onSave({
      title: fd.get('title'),
      segment: fd.get('segment'),
      offerId: fd.get('offerId') || null,
      summary: fd.get('summary'),
      results: fd.get('results'),
      publicOk: publicOk.checked,
      consentRef: fd.get('consentRef'),
    }),
  );
  return form;
}

function newCase() {
  return [
    pageHead({
      back: ['#cases', 'Cases'],
      title: 'Novo case',
      sub: 'Sem dados pessoais do cliente: descreva o trabalho e o resultado da empresa.',
    }),
    card(
      'Case',
      {},
      caseForm(null, 'Criar case', async (raw) => {
        await createCase(raw);
        flash('Case criado.');
        go('#cases');
      }),
    ),
  ];
}

function caseDetail(s, render) {
  const c = caseById(s.route.param);
  if (!c)
    return [
      pageHead({ back: ['#cases', 'Cases'], title: 'Case não encontrado' }),
      emptyState('Este case não existe mais ou o endereço está errado.'),
    ];
  if (c.archivedAt) {
    const offer = c.offerId ? offerById(c.offerId) : null;
    return [
      pageHead({ back: ['#cases', 'Cases'], title: c.title, badges: [badge('Arquivado')] }),
      h(
        'div',
        { class: 'box' },
        `Arquivado em ${formatWhen(c.archivedAt)}. Não aparece em mensagens nem na prontidão, e não pode ser editado.`,
      ),
      card(
        'Case',
        {},
        h(
          'dl',
          { class: 'pairs' },
          [
            ['Segmento', c.segment],
            ['Oferta', offer ? offerName(offer) : 'Todas as ofertas'],
            ['Resumo', c.summary],
            ['Resultados', c.results],
            ['Autorização', c.publicOk ? c.consentRef : 'Só uso interno'],
          ].map(([k, v]) => h('div', { class: 'pair' }, h('dt', {}, k), h('dd', {}, v || '—'))),
        ),
      ),
    ];
  }
  return [
    pageHead({
      back: ['#cases', 'Cases'],
      title: c.title,
      sub: `Atualizado em ${formatWhen(c.updatedAt)}.`,
    }),
    notice(s),
    card(
      'Case',
      {},
      caseForm(c, 'Salvar case', async (raw) => {
        const result = await updateCase(c.id, raw);
        if (!result.changed) return 'Nenhuma alteração: o case continua igual.';
        saved(s, render, 'Case salvo.');
      }),
    ),
    card(
      'Arquivar',
      { desc: 'O case sai das mensagens e da prontidão. O registro continua guardado.' },
      confirmButton('Arquivar case', {
        confirm:
          'Arquivar este case? Ele sai das mensagens e da prontidão e não pode mais ser editado. Não dá para desfazer.',
        yes: 'Sim, arquivar case',
        onYes: async () => {
          await archiveCase(c.id);
          flash(
            'Case arquivado. Ele saiu das mensagens e da prontidão e continua na lista de arquivados.',
          );
          go('#cases');
        },
      }),
    ),
  ];
}

const SCREENS = {
  estrategia: overview,
  'oferta-nova': newOffer,
  oferta: offerDetail,
  'oferta-editar': editOffer,
  rubrica: rubricEditor,
  score: scoringEditor,
  'icp-novo': newIcp,
  icp: icpDetail,
  voz: voiceScreen,
  cases: casesScreen,
  'case-novo': newCase,
  case: caseDetail,
};
