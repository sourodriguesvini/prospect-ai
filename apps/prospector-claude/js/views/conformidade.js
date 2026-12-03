// Conformidade (A3): LIA (avaliação de legítimo interesse) com aprovação e revogação, e
// identificação e opt-out. Rotas: #conformidade, #lia, #optout. Textos e regras como no
// Prospector (configuracoes/conformidade); a LIA vem do domínio, com o padrão ajustado ao
// Claude (LIA_DRAFT, ADR-0022).
import { formatWhen, h } from '../lib/dom.js';
import {
  area,
  checkedValues,
  checks,
  field,
  formBox,
  input,
  onSubmit,
  showErrors,
} from '../lib/forms.js';
import { store } from '../lib/store.js';
import {
  LIA_DRAFT,
  UNCHANGED,
  approveLia,
  compliance,
  contactPolicy,
  onStrategy,
  revokeLia,
  saveContactPolicy,
  saveLia,
  versionsOf,
} from '../services/strategy.js';
import {
  badge,
  card,
  draftNotice,
  flash,
  go,
  loading,
  pageHead,
  takeFlash,
  versionHistory,
} from '../ui/parts.js';
import { DRAFT_OPT_OUT_TEXT, formatCalendarDate } from '../vendor/dominio.js';

const CATEGORY_LABELS = [
  ['name', 'Nome'],
  ['role_title', 'Cargo'],
  ['work_email', 'E-mail corporativo'],
  ['work_phone', 'Telefone corporativo'],
  ['professional_profile_url', 'Endereço de perfil profissional (digitado por você)'],
  ['profession', 'Profissão'],
  ['organization', 'Organização onde trabalha'],
  ['location', 'Cidade e UF de atuação'],
];

const SOURCE_LABELS = [
  ['registry_qsa', 'Quadro de sócios (base CNPJ)'],
  ['company_website', 'Site da empresa'],
  ['user_input', 'Informado por você'],
  ['search_result', 'Trecho de resultado de busca'],
  ['professional_directory', 'Diretório profissional (só o trecho da busca)'],
  ['press', 'Notícia ou publicação da imprensa'],
];

const LIA_STATUS = {
  draft: ['Rascunho', 'warning'],
  approved: ['Aprovada', 'success'],
  expired: ['Revisão vencida', 'danger'],
  revoked: ['Revogada', 'danger'],
  superseded: ['Substituída', ''],
};

const LIA_SECTIONS = [
  [
    'Finalidade e interesse legítimo',
    [
      ['purpose', 'Finalidade', 1000, 'Para que os dados serão usados.'],
      ['legitimateInterest', 'Interesse legítimo', 2000, 'O interesse concreto da agência.'],
    ],
  ],
  [
    'Necessidade e minimização',
    [
      [
        'necessity',
        'Necessidade',
        2000,
        'Por que esses dados, e as alternativas menos intrusivas consideradas.',
      ],
    ],
  ],
  [
    'Balanceamento',
    [
      ['expectations', 'Expectativa do titular', 2000, ''],
      ['risks', 'Riscos e impactos para o titular', 2000, ''],
    ],
  ],
  [
    'Salvaguardas e conclusão',
    [
      ['safeguards', 'Salvaguardas', 2000, 'Transparência, opt-out, retenção, supressão.'],
      ['conclusion', 'Conclusão', 1000, 'A sua conclusão, como quem avaliou.'],
    ],
  ],
];

export function mount(root, route) {
  const s = { route, notice: null, dirty: false };
  root.addEventListener('input', () => (s.dirty = true));
  root.addEventListener('change', () => (s.dirty = true));
  const render = () => {
    s.dirty = false;
    const f = takeFlash();
    if (f) s.notice = f;
    if (!store.db) {
      root.replaceChildren(
        pageHead({ title: 'Conformidade' }),
        h(
          'div',
          { class: 'box warn' },
          'Abra o app pelo claude.ai para ler e salvar a conformidade.',
        ),
      );
      return;
    }
    if (!store.strategy.ready) {
      root.replaceChildren(pageHead({ title: 'Conformidade' }), loading());
      return;
    }
    const screen =
      { conformidade: overview, lia: liaForm, optout: optOutForm }[s.route.name] || overview;
    root.replaceChildren(...screen(s, render).filter(Boolean));
  };
  const off = onStrategy(() => !s.dirty && render());
  render();
  return {
    update(next) {
      s.route = next;
      s.notice = null;
      render();
      window.scrollTo({ top: 0 });
    },
    destroy: off,
  };
}

function liaText(content) {
  const cats = CATEGORY_LABELS.filter(([k]) => content.dataCategories?.includes(k)).map(
    ([, l]) => l,
  );
  const srcs = SOURCE_LABELS.filter(([k]) => content.dataSources?.includes(k)).map(([, l]) => l);
  return h(
    'dl',
    { class: 'lia-text' },
    LIA_SECTIONS.flatMap(([, fields]) => fields).map(([k, label]) =>
      h('div', {}, h('dt', {}, label), h('dd', {}, content[k] || '—')),
    ),
    h('div', {}, h('dt', {}, 'Dados pessoais tratados'), h('dd', {}, cats.join(', ') || '—')),
    h('div', {}, h('dt', {}, 'Origem dos dados'), h('dd', {}, srcs.join(', ') || '—')),
  );
}

function effectiveText(effective) {
  const v = effective.version;
  switch (effective.status) {
    case 'none':
      return ['Nenhuma LIA registrada. As abordagens estão bloqueadas.', 'warn'];
    case 'pending':
      return ['Há LIA em rascunho, mas nenhuma aprovada. As abordagens estão bloqueadas.', 'warn'];
    case 'approved':
      return [
        `LIA v${v.version} aprovada, com revisão até ${formatCalendarDate(v.reviewDueOn)}.`,
        'ok',
      ];
    case 'expired':
      return [
        `A revisão da LIA v${v.version} venceu em ${formatCalendarDate(v.reviewDueOn)}. Revise e aprove de novo para liberar as abordagens.`,
        'bad',
      ];
    case 'revoked':
      return [
        `A LIA v${v.version} foi revogada. As abordagens estão bloqueadas até uma nova aprovação.`,
        'bad',
      ];
    default:
      return ['', 'warn'];
  }
}

function overview(s, render) {
  const c = compliance();
  const latest = c.versions[0] || null;
  const [effText, effTone] = effectiveText(c.effective);
  const policy = contactPolicy();
  const current = c.effective.status === 'approved' ? c.effective.version : null;

  let approvePanel = null;
  if (latest && latest.status === 'draft') {
    const form = h(
      'form',
      { class: 'form', novalidate: true },
      formBox(),
      field(
        'Próxima revisão',
        input('reviewDueOn', c.suggestedReviewDueOn, {
          type: 'date',
          min: c.minReviewDueOn,
          max: c.maxReviewDueOn,
        }),
        {
          hint: 'Padrão: 12 meses. Sem parecer jurídico, não passe disso; o sistema aceita no máximo 24 meses.',
        },
      ),
      h(
        'label',
        { class: 'check-item', 'data-path': 'confirmed' },
        h('input', { type: 'checkbox', name: 'confirmed' }),
        h('span', {}, `Revisei a LIA v${latest.version} e assumo esta avaliação.`),
        h('span', { class: 'field-error', role: 'alert' }),
      ),
      h(
        'div',
        { class: 'actions' },
        h('button', { type: 'submit', class: 'btn accent' }, `Aprovar LIA v${latest.version}`),
      ),
    );
    onSubmit(form, async (fd) => {
      await approveLia(latest.id, {
        reviewDueOn: fd.get('reviewDueOn'),
        confirmed: fd.get('confirmed') === 'on',
      });
      s.notice = h(
        'div',
        { class: 'box ok', role: 'status' },
        'LIA aprovada. A data e a hora da aprovação ficaram registradas no histórico de ações.',
      );
      render();
    });
    approvePanel = card(
      `Aprovar a LIA v${latest.version}`,
      {
        desc: `Leia o texto abaixo. Aprovar registra data e hora; o texto aprovado não pode mais ser alterado.${current ? ` Ao aprovar, a v${latest.version} substitui a v${current.version} em vigor.` : ''}`,
      },
      liaText(latest.content),
      form,
    );
  }

  let revokePanel = null;
  if (current) {
    const box = h('div', {}, formBox());
    const confirmed = h('input', { type: 'checkbox', name: 'confirmed' });
    revokePanel = card(
      `Revogar a LIA v${current.version}`,
      {
        desc: 'Use se a avaliação deixou de valer. As abordagens ficam bloqueadas na hora, até outra versão ser aprovada.',
      },
      h('details', {}, h('summary', {}, 'Texto da LIA em vigor'), liaText(current.content)),
      box,
      h(
        'label',
        { class: 'check-item', 'data-path': 'confirmed' },
        confirmed,
        h(
          'span',
          {},
          'Entendo que, sem LIA em vigor, todas as ações de abordagem ficam bloqueadas.',
        ),
        h('span', { class: 'field-error', role: 'alert' }),
      ),
      h(
        'div',
        { class: 'actions-row' },
        h(
          'button',
          {
            type: 'button',
            class: 'btn danger',
            onclick: async (e) => {
              const button = e.currentTarget;
              button.disabled = true;
              try {
                await revokeLia(current.id, confirmed.checked);
                s.notice = h(
                  'div',
                  { class: 'box ok', role: 'status' },
                  'LIA revogada. As abordagens ficam bloqueadas até outra versão ser aprovada.',
                );
                render();
              } catch (error) {
                button.disabled = false;
                showErrors(revokePanel, error);
              }
            },
          },
          `Revogar LIA v${current.version}`,
        ),
      ),
    );
  }

  return [
    pageHead({
      back: ['#configuracoes', 'Configurações'],
      title: 'Conformidade',
      sub: 'LIA e opt-out: as condições de LGPD para abordar pessoas. Cada mudança cria uma versão nova e fica no histórico.',
    }),
    s.notice,
    h(
      'div',
      { class: 'box warn' },
      'O texto sugerido pelo sistema é um ponto de partida e ',
      h('strong', {}, 'não substitui validação jurídica'),
      '. Usar o legítimo interesse para prospectar empresas sem contato prévio ainda precisa do parecer de um advogado antes do primeiro envio.',
    ),
    card(
      'LIA: avaliação de legítimo interesse',
      {
        desc: 'Sem LIA aprovada e dentro do prazo de revisão, nenhuma ação de abordagem é liberada.',
        actions: [
          h(
            'a',
            { class: 'btn small', href: '#lia' },
            latest ? 'Editar (nova versão)' : 'Preencher LIA',
          ),
        ],
      },
      h('div', { class: `box ${effTone}` }, effText),
      c.versions.length
        ? h(
            'ul',
            { class: 'rows' },
            c.versions.map((v, i) => {
              const [label, tone] =
                v.status === 'draft' && i > 0
                  ? ['Não aprovada (substituída)', '']
                  : LIA_STATUS[v.status];
              const when = v.revokedAt
                ? `Revogada em ${formatWhen(v.revokedAt)}`
                : v.approvedAt
                  ? `Aprovada em ${formatWhen(v.approvedAt)} · revisão até ${formatCalendarDate(v.reviewDueOn)}`
                  : `Criada em ${formatWhen(v.createdAt)}`;
              return h(
                'li',
                {},
                h(
                  'div',
                  { class: 'row-item' },
                  h(
                    'span',
                    { class: 'main' },
                    h('span', { class: 'title' }, `v${v.version}`),
                    h('span', { class: 'sub' }, when),
                  ),
                  badge(label, tone),
                ),
              );
            }),
          )
        : h(
            'p',
            { class: 'muted small' },
            'Nenhuma versão ainda. Há um modelo guiado com texto sugerido para você revisar.',
          ),
    ),
    approvePanel,
    revokePanel,
    card(
      'Identificação e opt-out',
      {
        desc: 'Como a agência se apresenta, onde o titular exerce os direitos e como deixa de receber mensagens.',
        actions: [
          h(
            'a',
            { class: 'btn small', href: '#optout' },
            policy ? 'Editar (nova versão)' : 'Definir opt-out',
          ),
        ],
      },
      policy
        ? h(
            'dl',
            { class: 'pairs' },
            [
              ['Agência', policy.content.agencyName],
              ['Canal do titular', policy.content.privacyContact],
              ['Texto de opt-out', policy.content.optOutText],
              ['Versão', `v${policy.version}, salva em ${formatWhen(policy.createdAt)}`],
            ].map(([k, v]) => h('div', { class: 'pair' }, h('dt', {}, k), h('dd', {}, v))),
          )
        : h(
            'p',
            { class: 'muted small' },
            'Ainda não definido. Sem isto, as abordagens ficam bloqueadas.',
          ),
    ),
  ];
}

function liaForm(s) {
  const c = compliance();
  const latest = c.versions[0] || null;
  const content = latest?.content || LIA_DRAFT;
  const next = (latest?.version || 0) + 1;
  const sections = LIA_SECTIONS.map(([title, fields], i) =>
    h(
      'fieldset',
      { class: 'fieldset' },
      h('legend', {}, `${i + 1}. ${title}`),
      fields.map(([k, label, max, hint]) =>
        field(label, area(k, content[k], { maxlength: max, rows: k === 'conclusion' ? 3 : 5 }), {
          hint,
          required: true,
        }),
      ),
      i === 1
        ? [
            field(
              'Dados pessoais tratados',
              checks('dataCategories', CATEGORY_LABELS, content.dataCategories || []),
              {
                path: 'dataCategories',
                hint: 'Lista fechada de minimização: sem CPF nem dado sensível.',
              },
            ),
            field(
              'Origem dos dados',
              checks('dataSources', SOURCE_LABELS, content.dataSources || []),
              {
                path: 'dataSources',
              },
            ),
          ]
        : null,
    ),
  );
  const form = h(
    'form',
    { class: 'form', novalidate: true },
    formBox(),
    sections,
    h(
      'div',
      { class: 'actions' },
      h(
        'button',
        { type: 'submit', class: 'btn accent' },
        latest ? `Salvar como v${next}` : 'Salvar v1',
      ),
      h('a', { class: 'btn ghost', href: '#conformidade' }, 'Cancelar'),
    ),
  );
  onSubmit(form, async (fd) => {
    const raw = Object.fromEntries(LIA_SECTIONS.flatMap(([, f]) => f).map(([k]) => [k, fd.get(k)]));
    const result = await saveLia({
      ...raw,
      dataCategories: checkedValues(form, 'dataCategories'),
      dataSources: checkedValues(form, 'dataSources'),
    });
    if (!result.changed) return 'Nenhuma alteração: a última versão em rascunho tem o mesmo texto.';
    flash('Nova versão da LIA salva como rascunho. Ela só vale depois de aprovada, logo abaixo.');
    go('#conformidade');
  });
  const stale =
    c.effective.status === 'revoked' || c.effective.status === 'expired'
      ? h(
          'div',
          { class: 'box warn' },
          `A LIA v${c.effective.version.version} ${c.effective.status === 'revoked' ? 'foi revogada' : 'venceu'}. Para voltar a abordar, salve uma nova versão (pode manter o texto, se ele ainda vale) e aprove na Conformidade.`,
        )
      : null;
  return [
    pageHead({
      back: ['#conformidade', 'Conformidade'],
      title: 'LIA: avaliação de legítimo interesse',
      sub: 'Salvar cria uma versão em rascunho. A aprovação é um passo separado, na tela de Conformidade, e só vale para a versão mais recente.',
    }),
    stale,
    latest
      ? null
      : draftNotice(
          'Texto padrão para prospecção de empresas sem contato prévio, ajustado a este app (pesquisa e redação com o Claude, dados no claude.ai). Não é parecer jurídico: revise cada parte. A conclusão fica em branco de propósito, para você escrever a sua. Nada foi salvo ainda.',
        ),
    card('Modelo guiado', {}, form),
  ];
}

function optOutForm() {
  const policy = contactPolicy();
  const c = policy?.content || {};
  const form = h(
    'form',
    { class: 'form', novalidate: true },
    formBox(),
    field('Nome da agência', input('agencyName', c.agencyName, { maxlength: 120 }), {
      required: true,
    }),
    field(
      'Canal do titular',
      input('privacyContact', c.privacyContact, {
        maxlength: 200,
        placeholder: 'privacidade@suaagencia.com.br',
      }),
      {
        required: true,
        hint: 'E-mail ou endereço https:// público, onde o titular exerce os direitos.',
      },
    ),
    field(
      'Texto de opt-out',
      area('optOutText', c.optOutText ?? DRAFT_OPT_OUT_TEXT, { maxlength: 500, rows: 3 }),
      {
        required: true,
      },
    ),
    h(
      'div',
      { class: 'actions' },
      h(
        'button',
        { type: 'submit', class: 'btn accent' },
        policy ? `Salvar como v${policy.version + 1}` : 'Salvar',
      ),
      h('a', { class: 'btn ghost', href: '#conformidade' }, 'Cancelar'),
    ),
  );
  onSubmit(form, async (fd) => {
    const result = await saveContactPolicy({
      agencyName: fd.get('agencyName'),
      privacyContact: fd.get('privacyContact'),
      optOutText: fd.get('optOutText'),
    });
    if (!result.changed) return UNCHANGED;
    flash('Identificação e opt-out salvos como nova versão.');
    go('#conformidade');
  });
  return [
    pageHead({
      back: ['#conformidade', 'Conformidade'],
      title: 'Identificação e opt-out',
      sub: 'Como a agência se apresenta, onde o titular exerce os direitos e como deixa de receber mensagens.',
    }),
    policy
      ? null
      : draftNotice(
          'O texto de opt-out abaixo é o padrão do Prospector: promete só parar de enviar. Revise antes de salvar.',
        ),
    card('Identificação', {}, form),
    versionHistory('Versões', '', () => versionsOf('estrategia/optout/versoes')),
  ];
}
