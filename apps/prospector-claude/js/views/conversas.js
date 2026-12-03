// Conversas (A4): Para enviar, Em andamento, Funil e Aprovações; a página da oportunidade
// (estratégia, mensagens, conversa, follow-ups, etapa, detalhes, "Não contatar") e o pedido de
// abordagem. Rotas: #conversas, #conversas-andamento, #conversas-funil, #aprovacoes,
// #oportunidade-<id>, #abordagem-<empresa>. Textos como no Prospector (apps/web, conversas).
import { formatDate, formatDay, formatWhen, h, plural, todayLocal } from '../lib/dom.js';
import { canRun, engine } from '../lib/engine.js';
import {
  area,
  centsToBrl,
  checkedValues,
  checks,
  field,
  formBox,
  formatBrl,
  input,
  onSubmit,
  select,
} from '../lib/forms.js';
import { bus, companyById, store } from '../lib/store.js';
import { hrefFor } from '../nav.js';
import {
  CHOICE_LABELS,
  FOLLOWING_KINDS,
  KIND_WORDS,
  MESSAGE_STATUS,
  MODE_LABELS,
  OPENING_KINDS,
  STAGE_ORDER,
  TASK_STATUS_LABELS,
  TEXT_CHANNELS,
  activeRelationship,
  activeSuppression,
  analyzeReply,
  approachOptions,
  approvalById,
  approvalQueue,
  approveMessage,
  cancelRelationshipRun,
  cancelTask,
  changeStage,
  holdText,
  completeTask,
  contactStateOf,
  createTask,
  discardMessage,
  discardPlan,
  draftSuggestedReply,
  editMessage,
  emailPreview,
  funnel,
  gateOf,
  interactionsOf,
  issuesOf,
  persuasionOf,
  latestDossier,
  LOCKED_SUPPRESSION_REASONS,
  liftSuppression,
  messageById,
  messageProblems,
  messageStatus,
  newMessage,
  onRelationship,
  onRelationshipRun,
  openOpportunityFor,
  opportunityById,
  overview,
  planFor,
  prepareApproach,
  problemTexts,
  recordInbound,
  recordNote,
  recordOutbound,
  rescheduleTask,
  revokeApproval,
  rewriteMessage,
  senderIdentity,
  stageSuggestion,
  stagesOf,
  suppressCompany,
  suppressionsOf,
  tasksOf,
  threadsOf,
  updateOpportunity,
  versionsOf,
  writeMessage,
} from '../services/relationship.js';
import { offerName, onStrategy } from '../services/strategy.js';
import { engineSummary } from '../ui/engine-ui.js';
import {
  badge,
  card,
  confirmButton,
  emptyState,
  flash,
  go,
  loading,
  pageHead,
  takeFlash,
} from '../ui/parts.js';
import { gatePanel } from '../ui/readiness.js';
import {
  APPROACH_DEPTH_LABELS,
  APPROACH_OBJECTIVE_LABELS,
  APPROACH_STYLE_LABELS,
  ATTENTION_LABELS,
  INTERLOCUTOR_FUNCTION_LABELS,
  LOSS_REASON_LABELS,
  INTERACTION_DIRECTION_LABELS,
  MESSAGE_CHANNEL_LABELS,
  MESSAGE_KIND_LABELS,
  MESSAGE_TONE_LABELS,
  OPPORTUNITY_PRIORITY_LABELS,
  OPPORTUNITY_STAGE_LABELS,
  PROSPECT_DECISION_LABELS,
  REPLY_CLASSIFICATION_LABELS,
  REPLY_CONFIDENCE_LABELS,
  SUPPRESSION_REASON_LABELS,
  TASK_KIND_LABELS,
  THESIS_RECOMMENDATION_LABELS,
  proposalBlockers,
} from '../vendor/dominio.js';

const HEADER =
  'Nada sai do app sem você: toda mensagem passa por aprovação, você envia por conta própria e registra aqui.';
const TABS = [
  ['conversas', 'Para enviar'],
  ['conversas-andamento', 'Em andamento'],
  ['conversas-funil', 'Funil'],
  ['aprovacoes', 'Aprovações'],
];
const ATTENTION_TONES = {
  task_overdue: 'danger',
  reply_waiting_us: 'accent',
  task_due_today: 'warning',
  draft_to_review: 'warning',
};
const CLASSIFICATION_TONES = {
  interest: 'success',
  meeting_request: 'success',
  proposal_request: 'success',
  info_request: 'accent',
  question: 'accent',
  objection: 'warning',
  no_priority: 'warning',
  refusal: 'danger',
  stop_request: 'danger',
};
const STAGE_TONES = { won: 'success', lost: '', approach_ready: 'accent' };
const RECORD_CHANNELS = [
  'email',
  'linkedin_manual',
  'phone',
  'in_person',
  'whatsapp_optin',
  'other',
];
const TONES = ['consultative', 'direct', 'warm', 'formal'];
const opt = (labels, keys) => keys.map((k) => [k, labels[k]]);

function localNow() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${todayLocal(d)}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

const isoDay = (iso) => (iso ? todayLocal(new Date(iso)) : '');

function tabs(active) {
  return h(
    'nav',
    { class: 'tabs conv-tabs', 'aria-label': 'Seções de Conversas' },
    TABS.map(([route, label]) =>
      h(
        'a',
        {
          class: 'btn ghost small',
          href: `#${route}`,
          'aria-current': route === active ? 'page' : null,
        },
        label,
      ),
    ),
  );
}

const demoBadge = (o) => (o?.isDemo ? badge('DEMO', 'warning') : null);
const stageBadge = (stage) =>
  badge(OPPORTUNITY_STAGE_LABELS[stage] || stage, STAGE_TONES[stage] || '');
const statusBadge = (m) => {
  const st = MESSAGE_STATUS[messageStatus(m)] || MESSAGE_STATUS.draft;
  return badge(st.label, st.tone);
};

function oppRow(o, sub, right = null) {
  return h(
    'a',
    { class: 'row-item', href: hrefFor('oportunidade', o.id) },
    h(
      'span',
      { class: 'main' },
      h('span', { class: 'title' }, o.companyName, ' ', demoBadge(o)),
      h('span', { class: 'sub' }, sub),
    ),
    right,
  );
}

function messageRow(m, extra = null) {
  const o = opportunityById(m.opportunityId);
  const first = (m.subject || m.body.split('\n').find((l) => l.trim()) || '').slice(0, 110);
  return h(
    'a',
    { class: 'row-item', href: `${hrefFor('oportunidade', m.opportunityId)}` },
    h(
      'span',
      { class: 'main' },
      h('span', { class: 'title' }, o?.companyName || 'Empresa', ' ', demoBadge(o)),
      h(
        'span',
        { class: 'sub' },
        `${MESSAGE_KIND_LABELS[m.kind] || m.kind} · ${MESSAGE_CHANNEL_LABELS[m.channel] || m.channel} · ${first}`,
      ),
      extra,
    ),
    statusBadge(m),
  );
}

/** Problemas de uso de uma mensagem aprovada, conferidos agora (o hash é assíncrono). */
function usability(m) {
  const slot = h('span', { class: 'sub' }, 'Conferindo a aprovação…');
  messageProblems(m)
    .then((problems) => {
      const approval = approvalById(m.approvalId);
      slot.replaceChildren(
        problems.length
          ? h('span', { class: 'bad-text' }, problemTexts(problems).join(' '))
          : `Pode usar até ${formatWhen(approval?.expiresAt)}.`,
      );
    })
    .catch(() => slot.replaceChildren('Não foi possível conferir a aprovação agora.'));
  return slot;
}

// ---------------------------------------------------------------------------------------------
// Montagem
// ---------------------------------------------------------------------------------------------

export function mount(root, route) {
  const s = { route, notice: null, dirty: false, open: null, dossier: undefined, dossierFor: null };
  root.addEventListener('input', () => (s.dirty = true));
  root.addEventListener('change', () => (s.dirty = true));

  const render = () => {
    s.dirty = false;
    const flashBox = takeFlash();
    if (flashBox) s.notice = flashBox;
    if (!store.db) {
      root.replaceChildren(
        pageHead({ title: 'Conversas', sub: HEADER }),
        h(
          'div',
          { class: 'box warn' },
          'Abra o app pelo claude.ai para ler e salvar as conversas.',
        ),
      );
      return;
    }
    if (!store.rel.ready || !store.strategy.ready) {
      root.replaceChildren(
        pageHead({ title: 'Conversas', sub: HEADER }),
        store.rel.error
          ? h(
              'div',
              { class: 'box warn', role: 'alert' },
              `Não foi possível carregar as conversas: ${store.rel.error}`,
            )
          : loading(),
      );
      return;
    }
    const screen = SCREENS[s.route.name] || toSend;
    root.replaceChildren(...screen(s, render).filter(Boolean));
  };

  const refresh = () => !s.dirty && render();
  const offs = [
    onRelationship(refresh),
    onStrategy(refresh),
    bus.on('companies', refresh),
    bus.on('engine', refresh),
    onRelationshipRun((ev) => {
      if (ev.running) return refresh();
      if (s.route.name === 'abordagem' && ev.companyId === s.route.param) {
        if (ev.opportunityId && !ev.error) {
          flash('Abordagem preparada: revise a estratégia e o rascunho antes de aprovar.');
          go(hrefFor('oportunidade', ev.opportunityId));
          return;
        }
        s.notice = h(
          'div',
          { class: 'box bad', role: 'alert' },
          ev.error || 'A abordagem não foi preparada.',
        );
        render();
        return;
      }
      if (ev.error && s.route.name === 'oportunidade') {
        s.notice = h('div', { class: 'box bad', role: 'alert' }, ev.error);
      }
      s.dirty = false;
      render();
    }),
  ];
  render();
  return {
    update(next) {
      s.route = next;
      s.notice = null;
      s.open = null;
      render();
      window.scrollTo({ top: 0 });
    },
    destroy: () => offs.forEach((off) => off()),
  };
}

/** Roda uma ação, mostra o erro no lugar e redesenha. */
async function act(s, render, fn, okText = '') {
  try {
    const text = await fn();
    s.notice =
      okText || (typeof text === 'string' && text)
        ? h('div', { class: 'box ok', role: 'status' }, okText || text)
        : null;
  } catch (error) {
    s.notice = h('div', { class: 'box bad', role: 'alert' }, errorText(error));
  }
  s.dirty = false;
  render();
}

function errorText(error) {
  if (error?.form?.length || error?.fields) {
    const list = [...(error.form || []), ...Object.values(error.fields || {})];
    return list.length > 1
      ? h(
          'ul',
          {},
          list.map((t) => h('li', {}, t)),
        )
      : list[0];
  }
  return error?.message || 'Não foi possível concluir.';
}

/** Botão que abre/fecha um formulário embutido (um aberto por vez). */
function toggle(s, render, key, label, { cls = 'btn small' } = {}) {
  return h(
    'button',
    {
      type: 'button',
      class: cls,
      'aria-expanded': s.open === key ? 'true' : 'false',
      onclick: () => {
        s.open = s.open === key ? null : key;
        s.dirty = false;
        render();
      },
    },
    s.open === key ? 'Fechar' : label,
  );
}

function runningBox(kind, oppId, companyId) {
  const a = activeRelationship;
  const mine =
    a.kind && ((oppId && a.opportunityId === oppId) || (companyId && a.companyId === companyId));
  if (!mine || (kind && a.kind !== kind)) return null;
  const what = {
    abordagem: 'preparando a abordagem',
    mensagem: 'escrevendo a mensagem',
    resposta: 'lendo a resposta',
  }[a.kind];
  return h(
    'div',
    { class: 'box', role: 'status' },
    h('span', { class: 'spinner', 'aria-hidden': 'true' }),
    ` O Claude está ${what}. Leva alguns minutos; você pode sair desta tela. `,
    h(
      'button',
      { type: 'button', class: 'btn ghost small', onclick: cancelRelationshipRun },
      'Cancelar',
    ),
  );
}

function engineNote() {
  if (canRun()) return null;
  if (engine.run)
    return h(
      'p',
      { class: 'small muted' },
      `O Claude Code está ocupado (${engine.run.label}). Espere terminar.`,
    );
  return h(
    'p',
    { class: 'small muted' },
    `${engineSummary().text}. Veja em Configurações › Motor.`,
  );
}

// ---------------------------------------------------------------------------------------------
// Para enviar
// ---------------------------------------------------------------------------------------------

function toSend(s) {
  const gate = gateOf(null);
  const q = approvalQueue();
  const ready = store.rel.opportunities.filter((o) => !o.closedAt && o.stage === 'approach_ready');
  const withOpen = new Set(
    store.rel.opportunities.filter((o) => !o.closedAt).map((o) => o.companyId),
  );
  const toApproach = store.companies.filter(
    (c) => c.lastVerdict === 'vale_abordar' && !withOpen.has(c.id) && !activeSuppression(c.id),
  );
  return [
    pageHead({ title: 'Conversas', sub: HEADER }),
    tabs('conversas'),
    s.notice,
    card(
      'Pronto para aprovar mensagens?',
      {},
      gatePanel(gate, {
        title: 'Conformidade para abordar',
        readyText:
          'Voz da agência, identificação e opt-out e LIA aprovada: dá para aprovar mensagens.',
        blockedText: 'Sem isto, nenhuma mensagem pode ser aprovada. Resolva os itens abaixo.',
      }),
    ),
    h(
      'div',
      { class: 'grid-2' },
      card(
        'Rascunhos para revisar',
        { desc: 'A versão mais nova de cada mensagem que espera sua decisão.' },
        q.toReview.length
          ? h(
              'div',
              { class: 'rows' },
              q.toReview.slice(0, 20).map((m) => messageRow(m)),
            )
          : emptyState(
              'Nenhum rascunho esperando',
              'Prepare uma abordagem a partir de uma empresa investigada.',
            ),
      ),
      card(
        'Aprovadas, para você enviar',
        { desc: 'Envie por fora do app e registre o contato feito na oportunidade.' },
        q.approved.length
          ? h(
              'div',
              { class: 'rows' },
              q.approved.slice(0, 20).map((m) => messageRow(m, usability(m))),
            )
          : emptyState('Nada aprovado esperando envio'),
      ),
    ),
    h(
      'div',
      { class: 'grid-2' },
      card(
        'Abordagens preparadas',
        { desc: 'Oportunidades na etapa "Abordagem pronta".' },
        ready.length
          ? h(
              'div',
              { class: 'rows' },
              ready.map((o) =>
                oppRow(o, planFor(o.id)?.content?.proposal?.title || 'Sem estratégia salva'),
              ),
            )
          : emptyState('Nenhuma abordagem preparada'),
      ),
      card(
        'Vale abordar, sem oportunidade aberta',
        { desc: 'Empresas com veredito "Vale abordar" na última investigação.' },
        toApproach.length
          ? h(
              'div',
              { class: 'rows' },
              toApproach
                .slice(0, 12)
                .map((c) =>
                  h(
                    'div',
                    { class: 'row-item' },
                    h(
                      'span',
                      { class: 'main' },
                      h('a', { class: 'title', href: hrefFor('empresa', c.id) }, c.name),
                      h('span', { class: 'sub' }, c.lastHeadline || 'tese pronta'),
                    ),
                    h(
                      'a',
                      { class: 'btn small accent', href: hrefFor('abordagem', c.id) },
                      'Preparar abordagem',
                    ),
                  ),
                ),
            )
          : emptyState('Nenhuma empresa esperando abordagem'),
      ),
    ),
  ];
}

// ---------------------------------------------------------------------------------------------
// Em andamento
// ---------------------------------------------------------------------------------------------

function inProgress(s) {
  const ov = overview();
  const talking = ov.open.filter(
    (o) => !['identified', 'qualified', 'approach_ready'].includes(o.stage),
  );
  return [
    pageHead({ title: 'Conversas', sub: HEADER }),
    tabs('conversas-andamento'),
    s.notice,
    h(
      'div',
      { class: 'tiles' },
      tile('Follow-ups vencidos', ov.overdue, ov.overdue ? 'accent' : ''),
      tile('Follow-ups para hoje', ov.dueToday, ''),
      tile('Rascunhos para revisar', ov.drafts, 'dusk'),
      tile('Oportunidades abertas', ov.open.length, 'dark'),
    ),
    card(
      'Para acompanhar hoje',
      {
        desc: 'O que pede atenção, do mais urgente ao menos urgente. Empresa em "Não contatar" não gera cobrança.',
      },
      ov.items.length
        ? h(
            'div',
            { class: 'rows' },
            ov.items
              .slice(0, 40)
              .map((it) =>
                h(
                  'a',
                  { class: 'row-item', href: hrefFor('oportunidade', it.opportunityId) },
                  h(
                    'span',
                    { class: 'main' },
                    h(
                      'span',
                      { class: 'title' },
                      it.companyName,
                      it.isDemo ? ' ' : '',
                      it.isDemo ? badge('DEMO', 'warning') : null,
                    ),
                    h('span', { class: 'sub' }, it.detail),
                  ),
                  badge(ATTENTION_LABELS[it.kind] || it.kind, ATTENTION_TONES[it.kind] || ''),
                ),
              ),
          )
        : emptyState('Nada pedindo atenção agora'),
    ),
    card(
      'Em contato',
      { desc: 'Oportunidades abertas depois do primeiro contato.' },
      talking.length
        ? h(
            'div',
            { class: 'rows' },
            talking.map((o) =>
              oppRow(
                o,
                [
                  OPPORTUNITY_STAGE_LABELS[o.stage],
                  o.lastInteractionAt ? `último contato ${formatWhen(o.lastInteractionAt)}` : '',
                  o.nextAction ? `próximo: ${o.nextAction}` : '',
                ]
                  .filter(Boolean)
                  .join(' · '),
                stageBadge(o.stage),
              ),
            ),
          )
        : emptyState('Nenhuma conversa em andamento'),
    ),
  ];
}

function tile(label, value, tone) {
  return h(
    'div',
    { class: `tile ${tone}`.trim() },
    h('span', { class: 'lbl' }, label),
    h('span', { class: 'big' }, String(value)),
  );
}

// ---------------------------------------------------------------------------------------------
// Funil
// ---------------------------------------------------------------------------------------------

function funnelView(s) {
  const cols = funnel();
  const total = cols.reduce((n, c) => n + c.items.length, 0);
  return [
    pageHead({ title: 'Conversas', sub: HEADER }),
    tabs('conversas-funil'),
    s.notice,
    total
      ? h(
          'div',
          { class: 'funnel' },
          cols.map((c) =>
            h(
              'section',
              { class: 'panel funnel-col' },
              h('h2', {}, c.label, h('span', { class: 'count num' }, String(c.items.length))),
              c.items.length
                ? h(
                    'div',
                    { class: 'rows' },
                    c.items
                      .slice(0, 30)
                      .map((o) =>
                        oppRow(
                          o,
                          [
                            OPPORTUNITY_PRIORITY_LABELS[o.priority]
                              ? `prioridade ${OPPORTUNITY_PRIORITY_LABELS[o.priority].toLowerCase()}`
                              : '',
                            o.nextAction,
                          ]
                            .filter(Boolean)
                            .join(' · ') || 'sem próximo passo',
                        ),
                      ),
                  )
                : h('p', { class: 'small muted' }, 'Nenhuma.'),
            ),
          ),
        )
      : card(
          'Funil',
          {},
          emptyState(
            'Nenhuma oportunidade ainda',
            'Abra uma oportunidade ou prepare uma abordagem a partir de uma empresa.',
          ),
        ),
  ];
}

// ---------------------------------------------------------------------------------------------
// Aprovações
// ---------------------------------------------------------------------------------------------

function approvalsView(s, render) {
  const q = approvalQueue();
  const recent = store.rel.approvals.slice(0, 30);
  return [
    pageHead({ title: 'Aprovações', sub: HEADER }),
    tabs('aprovacoes'),
    s.notice,
    card(
      'Esperando sua decisão',
      {
        desc: 'Aprovar trava o conteúdo exato (hash do canal, assunto e texto) por 72 horas, para um único envio.',
      },
      q.toReview.length
        ? h(
            'div',
            { class: 'stack' },
            q.toReview.map((m) => reviewItem(m, s, render)),
          )
        : emptyState('Nada esperando você', 'Toda mensagem passa por aqui antes de você usá-la.'),
    ),
    card(
      'Decisões recentes',
      {},
      recent.length
        ? h(
            'div',
            { class: 'rows' },
            recent.map((a) => {
              const m = messageById(a.messageId);
              const o = opportunityById(a.opportunityId);
              const state = a.usedAt
                ? badge('Usada', 'success')
                : a.status === 'revoked'
                  ? badge('Revogada', '')
                  : Date.parse(a.expiresAt) <= Date.now()
                    ? badge('Vencida', 'warning')
                    : badge('Aprovada', 'success');
              return h(
                'a',
                { class: 'row-item', href: hrefFor('oportunidade', a.opportunityId) },
                h(
                  'span',
                  { class: 'main' },
                  h('span', { class: 'title' }, o?.companyName || 'Empresa', ' ', demoBadge(o)),
                  h(
                    'span',
                    { class: 'sub' },
                    `${formatWhen(a.decidedAt)} · ${MESSAGE_CHANNEL_LABELS[a.channel] || a.channel}${m?.subject ? ` · ${m.subject}` : ''}${a.revokeReason ? ` · ${a.revokeReason}` : ''}`,
                  ),
                ),
                state,
              );
            }),
          )
        : emptyState('Nenhuma decisão ainda'),
    ),
  ];
}

/** Avisos de persuasão antiética (Parte 13): não impedem a aprovação, pedem releitura. */
function persuasionBox(m) {
  const found = persuasionOf(m);
  return found.length
    ? h(
        'div',
        { class: 'box' },
        h('strong', {}, 'Vale reler o tom (não impede a aprovação):'),
        h(
          'ul',
          {},
          found.map((i) => h('li', {}, `${i.message} Trecho: "${i.excerpt}".`)),
        ),
      )
    : null;
}

function reviewItem(m, s, render) {
  const o = opportunityById(m.opportunityId);
  const issues = issuesOf(m);
  return h(
    'article',
    { class: 'msg panel' },
    h(
      'header',
      { class: 'msg-head' },
      h(
        'a',
        { href: hrefFor('oportunidade', m.opportunityId) },
        h('strong', {}, o?.companyName || 'Empresa'),
      ),
      ' ',
      demoBadge(o),
      h(
        'span',
        { class: 'small muted' },
        ` · ${MESSAGE_KIND_LABELS[m.kind]} · ${MESSAGE_CHANNEL_LABELS[m.channel]} · v${m.version}`,
      ),
    ),
    m.subject ? h('p', { class: 'msg-subject' }, m.subject) : null,
    h('div', { class: 'msg-body' }, m.body),
    issues.length
      ? h(
          'div',
          { class: 'box warn' },
          h('strong', {}, 'Antes de aprovar:'),
          h(
            'ul',
            {},
            issues.map((i) => h('li', {}, i.message)),
          ),
        )
      : null,
    persuasionBox(m),
    h(
      'div',
      { class: 'actions-row' },
      h(
        'button',
        {
          type: 'button',
          class: 'btn accent small',
          disabled: issues.length ? true : null,
          onclick: () =>
            act(
              s,
              render,
              () => approveMessage(m.id),
              'Mensagem aprovada por 72 horas. Envie por fora e registre o contato.',
            ),
        },
        'Aprovar',
      ),
      h(
        'a',
        { class: 'btn small ghost', href: hrefFor('oportunidade', m.opportunityId) },
        'Abrir a oportunidade',
      ),
    ),
  );
}

// ---------------------------------------------------------------------------------------------
// Oportunidade
// ---------------------------------------------------------------------------------------------

function opportunityView(s, render) {
  const o = opportunityById(s.route.param);
  if (!o)
    return [
      pageHead({ back: ['#conversas', 'Conversas'], title: 'Oportunidade' }),
      emptyState('Oportunidade não encontrada', 'Ela pode ter sido apagada pelo armazenamento.'),
    ];
  const sup = activeSuppression(o.companyId);
  const suggestion = stageSuggestion(o.id);
  return [
    pageHead({
      back: ['#conversas', 'Conversas'],
      title: o.companyName,
      sub: `Aberta em ${formatWhen(o.createdAt)}${o.closedAt ? ` · encerrada em ${formatWhen(o.closedAt)}` : ''}`,
      badges: [
        stageBadge(o.stage),
        badge(`Prioridade ${(OPPORTUNITY_PRIORITY_LABELS[o.priority] || 'média').toLowerCase()}`),
        o.isDemo ? badge('DEMO', 'warning') : null,
        sup ? badge('Não contatar', 'danger') : null,
      ].filter(Boolean),
      actions: [
        h('a', { class: 'btn ghost', href: hrefFor('empresa', o.companyId) }, 'Ver a empresa'),
      ],
    }),
    s.notice,
    sup
      ? h(
          'div',
          { class: 'box bad', role: 'alert' },
          h('strong', {}, 'Não contatar. '),
          `${SUPPRESSION_REASON_LABELS[sup.reason] || sup.reason}. Nada pode ser preparado, aprovado nem registrado como contato feito para esta empresa.`,
        )
      : null,
    runningBox(null, o.id, null),
    suggestion && !sup
      ? h(
          'div',
          { class: 'box', role: 'status' },
          h('strong', {}, `Sugestão: mover para "${OPPORTUNITY_STAGE_LABELS[suggestion.to]}". `),
          suggestion.reason,
          ' ',
          h(
            'button',
            {
              type: 'button',
              class: 'btn small',
              onclick: () =>
                suggestion.to === 'lost'
                  ? ((s.open = 'stage'), (s.dirty = false), render())
                  : act(s, render, () => changeStage(o.id, suggestion.to)),
            },
            suggestion.to === 'lost' ? 'Encerrar como perdida' : 'Mover',
          ),
        )
      : null,
    strategyCard(o, s, render),
    messagesCard(o, s, render),
    conversationCard(o, s, render),
    tasksCard(o, s, render),
    h('div', { class: 'grid-2' }, stageCard(o, s, render), detailsCard(o, s, render)),
    suppressionCard(o, s, render),
  ];
}

const pair = (label, value) =>
  value
    ? h('div', { class: 'pair' }, h('span', { class: 'k' }, label), h('span', {}, value))
    : null;
const bulletPair = (label, items) =>
  items?.length
    ? h(
        'div',
        { class: 'pair' },
        h('span', { class: 'k' }, label),
        h(
          'ul',
          { class: 'bullets' },
          items.map((x) => h('li', {}, x)),
        ),
      )
    : null;

function strategyCard(o, s, render) {
  const plan = planFor(o.id);
  const prepare =
    o.closedAt || activeSuppression(o.companyId)
      ? null
      : h(
          'a',
          { class: 'btn small', href: hrefFor('abordagem', o.companyId) },
          plan ? 'Preparar de novo' : 'Preparar abordagem',
        );
  if (!plan)
    return card(
      'Estratégia',
      {
        desc: 'Por que falar com a empresa agora, o que propor e com que evidências.',
        actions: [prepare].filter(Boolean),
      },
      emptyState(
        'Nenhuma estratégia preparada',
        'O Claude prepara a estratégia e o primeiro rascunho a partir do dossiê da empresa.',
      ),
    );
  const c = plan.content;
  const p = c.proposal;
  const ev = new Map((plan.evidence || []).map((e) => [e.ref, e]));
  const caseByRef = new Map((plan.cases || []).map((k) => [k.ref, k]));
  // A empresa foi investigada de novo depois da estratégia: ela pode não valer mais.
  const lastAnalysisAt = companyById(o.companyId)?.lastAnalysisAt;
  const stale = Boolean(lastAnalysisAt && plan.createdAt && lastAnalysisAt > plan.createdAt);
  return card(
    'Estratégia',
    {
      desc: `Preparada em ${formatWhen(plan.createdAt)} com base ${plan.basis === 'sufficient' ? 'suficiente' : 'limitada'} · ${plan.promptVersion} · ${plan.model}`,
      actions: [
        prepare,
        confirmButton('Descartar', {
          confirm: 'Descartar esta estratégia? As mensagens continuam.',
          yes: 'Descartar',
          onYes: () => act(s, render, () => discardPlan(plan.id), 'Estratégia descartada.'),
        }),
      ].filter(Boolean),
    },
    stale
      ? h(
          'div',
          { class: 'box warn', role: 'status' },
          `A empresa foi investigada de novo em ${formatWhen(lastAnalysisAt)}, depois desta estratégia. Confira se ela ainda vale ou prepare de novo antes de aprovar.`,
        )
      : null,
    h(
      'div',
      { class: 'pairs' },
      pair('Oportunidade', c.opportunity),
      pair('Objetivo', APPROACH_OBJECTIVE_LABELS[c.objective] || c.objective),
      pair('Com quem falar', c.counterpartRole),
      pair(
        'Canal',
        `${MESSAGE_CHANNEL_LABELS[c.channel] || c.channel}${c.channelReason ? ` · ${c.channelReason}` : ''}`,
      ),
      pair('Próximo passo', c.nextStep),
      c.thesisBasis
        ? pair(
            'Ângulo da tese',
            `${c.thesisBasis.title} (${CHOICE_LABELS[c.thesisBasis.choice] || c.thesisBasis.choice})`,
          )
        : null,
      c.strategic
        ? pair(
            'Tipo de abordagem',
            `${c.strategic.depth} · ${APPROACH_DEPTH_LABELS[c.strategic.depth]}${c.strategic.exploratory ? ' (exploratória)' : ''}`,
          )
        : null,
      c.strategic
        ? pair('Estilo', APPROACH_STYLE_LABELS[c.strategic.style] || c.strategic.style)
        : null,
      c.strategic
        ? pair(
            'Função indicada no dossiê',
            INTERLOCUTOR_FUNCTION_LABELS[c.strategic.interlocutor] || c.strategic.interlocutor,
          )
        : null,
      c.strategic
        ? pair('Decisão do dossiê', PROSPECT_DECISION_LABELS[c.strategic.decision] || '')
        : null,
    ),
    h('p', { class: 'lead' }, c.argument),
    c.evidence?.length
      ? h(
          'div',
          { class: 'pair' },
          h('span', { class: 'k' }, 'Sustentado por'),
          h(
            'ul',
            { class: 'bullets' },
            c.evidence.map((point) =>
              h(
                'li',
                {},
                point.statement,
                h(
                  'ul',
                  { class: 'refs small muted' },
                  point.refs.map((r) => {
                    const e = ev.get(r);
                    return e
                      ? h(
                          'li',
                          {},
                          `${KIND_WORDS[e.kind] || e.kind}: ${e.statement}`,
                          e.source ? ` — ${e.source}` : '',
                          e.date ? `, ${formatDate(e.date)}` : '',
                        )
                      : null;
                  }),
                ),
              ),
            ),
          ),
        )
      : h(
          'p',
          { class: 'small muted' },
          'Nenhuma frase da estratégia ficou ligada a uma evidência citável do dossiê.',
        ),
    p
      ? h(
          'div',
          { class: 'pairs' },
          pair('Proposta', `${p.title} (${MODE_LABELS[p.mode] || p.mode})`),
          pair('Perfil', p.profileName),
          bulletPair(
            'Frentes',
            p.families.map((f) => f.name),
          ),
          bulletPair('Serviços', p.services),
          pair('Por quê', p.rationale),
          pair('Objetivo da primeira interação', p.objective),
          pair('Sua observação', p.note),
        )
      : null,
    h(
      'div',
      { class: 'pairs' },
      bulletPair('O que falta saber', c.gaps),
      bulletPair('Riscos', c.risks),
      bulletPair(
        'Cases citados',
        (c.caseRefs || []).map((r) => caseByRef.get(r)?.title).filter(Boolean),
      ),
      plan.offerId ? pair('Oferta da Estratégia', offerLabel(plan.offerId)) : null,
    ),
  );
}

function offerLabel(id) {
  const offer = store.strategy.offers.find((x) => x.id === id);
  return offer ? offerName(offer) : 'Oferta removida';
}

function messagesCard(o, s, render) {
  const threads = threadsOf(o.id);
  const blocked = o.closedAt || activeSuppression(o.companyId);
  return card(
    'Mensagens',
    {
      desc: 'Cada mensagem guarda as versões. Editar cria uma versão nova; a aprovação vale só para a versão aprovada.',
      actions: blocked
        ? []
        : [toggle(s, render, 'new', 'Nova mensagem', { cls: 'btn small accent' })],
    },
    s.open === 'new' ? newMessageForm(o, s, render) : null,
    threads.length
      ? h(
          'div',
          { class: 'stack' },
          threads.map((m) => threadItem(m, o, s, render)),
        )
      : emptyState('Nenhuma mensagem ainda', 'Prepare a abordagem ou escreva uma mensagem.'),
  );
}

function threadItem(m, o, s, render) {
  const versions = versionsOf(m.threadId);
  const status = messageStatus(m);
  const blocked = o.closedAt || activeSuppression(o.companyId);
  const issues = status === 'draft' ? issuesOf(m) : [];
  const preview = m.channel === 'email' ? emailPreview(m) : null;
  const buttons = [];
  if (!blocked && status === 'draft') {
    buttons.push(
      h(
        'button',
        {
          type: 'button',
          class: 'btn accent small',
          disabled: issues.length ? true : null,
          onclick: () =>
            act(
              s,
              render,
              () => approveMessage(m.id),
              'Mensagem aprovada por 72 horas. Envie por fora e registre o contato.',
            ),
        },
        'Aprovar',
      ),
      toggle(s, render, `edit:${m.id}`, 'Editar'),
      toggle(s, render, `rewrite:${m.id}`, 'Reescrever com o Claude'),
    );
  }
  if (!blocked && status === 'approved' && !approvalById(m.approvalId)?.usedAt) {
    buttons.push(
      toggle(s, render, `sent:${m.id}`, 'Registrar contato feito', { cls: 'btn accent small' }),
      h(
        'button',
        { type: 'button', class: 'btn small', onclick: () => copyText(m, s, render) },
        'Copiar texto',
      ),
      toggle(s, render, `edit:${m.id}`, 'Editar'),
      confirmButton('Revogar', {
        confirm: 'Revogar a aprovação?',
        yes: 'Revogar',
        onYes: () =>
          act(
            s,
            render,
            () => revokeApproval(m.id, 'Revogada por você.'),
            'Aprovação revogada: a mensagem voltou a rascunho.',
          ),
      }),
    );
  }
  if (
    !blocked &&
    (status === 'draft' || status === 'approved') &&
    !approvalById(m.approvalId)?.usedAt
  ) {
    buttons.push(
      confirmButton('Descartar', {
        confirm: 'Descartar esta mensagem?',
        yes: 'Descartar',
        onYes: () => act(s, render, () => discardMessage(m.id), 'Mensagem descartada.'),
      }),
    );
  }
  const approval = m.approvalId ? approvalById(m.approvalId) : null;
  return h(
    'article',
    { class: 'msg panel' },
    h(
      'header',
      { class: 'msg-head' },
      statusBadge(m),
      ' ',
      h('strong', {}, MESSAGE_KIND_LABELS[m.kind] || m.kind),
      h(
        'span',
        { class: 'small muted' },
        ` · ${MESSAGE_CHANNEL_LABELS[m.channel] || m.channel}${m.tone ? ` · tom ${MESSAGE_TONE_LABELS[m.tone]?.toLowerCase() || m.tone}` : ''} · v${m.version} · ${m.origin === 'ai' ? `Claude (${m.promptVersion || 'sem versão'})` : 'escrita por você'} · ${formatWhen(m.createdAt)}`,
      ),
    ),
    m.subject ? h('p', { class: 'msg-subject' }, m.subject) : null,
    h('div', { class: 'msg-body' }, m.body),
    issues.length
      ? h(
          'div',
          { class: 'box warn' },
          h('strong', {}, 'Antes de aprovar:'),
          h(
            'ul',
            {},
            issues.map((i) => h('li', {}, i.message)),
          ),
        )
      : null,
    status === 'draft' ? persuasionBox(m) : null,
    status === 'approved' ? h('p', { class: 'small' }, usability(m)) : null,
    approval?.usedAt
      ? h(
          'p',
          { class: 'small muted' },
          `Usada num contato registrado em ${formatWhen(approval.usedAt)}.`,
        )
      : null,
    buttons.length ? h('div', { class: 'actions-row' }, buttons) : null,
    s.open === `edit:${m.id}` ? editForm(m, s, render) : null,
    s.open === `rewrite:${m.id}` ? rewriteForm(m, s, render) : null,
    s.open === `sent:${m.id}` ? sentForm(m, s, render) : null,
    preview
      ? h(
          'details',
          { class: 'fold' },
          h('summary', {}, 'Ver como e-mail (com quem assina)'),
          h('iframe', {
            class: 'email-frame',
            sandbox: '',
            title: 'Prévia do e-mail',
            srcdoc: preview.html,
          }),
        )
      : m.channel === 'email' && !senderIdentity()
        ? h(
            'p',
            { class: 'small muted' },
            'Para ver como e-mail, cadastre quem assina em Configurações › E-mail.',
          )
        : null,
    versions.length > 1
      ? h(
          'details',
          { class: 'fold' },
          h('summary', {}, `Versões anteriores (${versions.length - 1})`),
          versions
            .slice(1)
            .map((v) =>
              h(
                'div',
                { class: 'old-version' },
                h(
                  'p',
                  { class: 'small muted' },
                  `v${v.version} · ${formatWhen(v.createdAt)} · ${MESSAGE_STATUS[v.status === 'discarded' ? 'discarded' : 'superseded'].label}`,
                ),
                v.subject ? h('p', { class: 'msg-subject' }, v.subject) : null,
                h('div', { class: 'msg-body' }, v.body),
              ),
            ),
        )
      : null,
  );
}

async function copyText(m, s, render) {
  const text = m.subject ? `${m.subject}\n\n${m.body}` : m.body;
  try {
    await navigator.clipboard.writeText(text);
    s.notice = h(
      'div',
      { class: 'box ok', role: 'status' },
      'Texto copiado. Cole no seu e-mail ou no LinkedIn e envie por lá.',
    );
  } catch {
    s.notice = h(
      'div',
      { class: 'box warn', role: 'status' },
      'O navegador não deixou copiar: selecione o texto da mensagem e copie.',
    );
  }
  render();
}

function editForm(m, s, render) {
  const form = h(
    'form',
    { class: 'form inline-form' },
    m.channel === 'email'
      ? field('Assunto', input('subject', m.subject || '', { maxlength: 160 }))
      : null,
    field('Texto', area('body', m.body, { rows: 12 }), {
      hint: 'O rodapé de opt-out e o canal do titular ficam no fim enquanto forem exigidos.',
      required: true,
    }),
    formBox(),
    h(
      'div',
      { class: 'actions-row' },
      h('button', { class: 'btn accent small', type: 'submit' }, 'Salvar como nova versão'),
    ),
  );
  onSubmit(form, async (fd) => {
    await editMessage(m.id, { subject: fd.get('subject'), body: fd.get('body') });
    s.open = null;
    s.notice = h(
      'div',
      { class: 'box ok', role: 'status' },
      'Nova versão salva. Ela precisa de aprovação.',
    );
    s.dirty = false;
    render();
  });
  return form;
}

function rewriteForm(m, s, render) {
  const form = h(
    'form',
    { class: 'form inline-form' },
    field('O que mudar', area('instruction', '', { rows: 3, maxlength: 800 }), {
      hint: 'Ex.: "mais curta", "cite o lançamento", "sem falar de reunião". O Claude mantém o resto.',
    }),
    field('Tom', select('tone', opt(MESSAGE_TONE_LABELS, TONES), m.tone || 'consultative')),
    formBox(),
    engineNote(),
    h(
      'div',
      { class: 'actions-row' },
      h(
        'button',
        { class: 'btn accent small', type: 'submit', disabled: canRun() ? null : true },
        'Reescrever',
      ),
    ),
  );
  onSubmit(form, async (fd) => {
    await rewriteMessage(m.id, {
      instruction: fd.get('instruction'),
      tone: fd.get('tone') !== m.tone ? fd.get('tone') : '',
    });
    s.open = null;
    s.dirty = false;
    render();
  });
  return form;
}

function sentForm(m, s, render) {
  const form = h(
    'form',
    { class: 'form inline-form' },
    h(
      'p',
      { class: 'small muted' },
      'Registre depois de enviar por fora do app. A aprovação é conferida de novo agora (texto, validade, "Não contatar" e conformidade).',
    ),
    field('Quando você enviou', input('occurredAt', localNow(), { type: 'datetime-local' })),
    h(
      'label',
      { class: 'check-item' },
      h('input', { type: 'checkbox', name: 'moveStage', checked: true }),
      h('span', {}, 'Mover para "Contatada" (se ainda estiver antes)'),
    ),
    field(
      'Follow-up',
      select(
        'followUpDays',
        [
          ['0', 'Não marcar'],
          ['3', 'Em 3 dias'],
          ['5', 'Em 5 dias'],
          ['7', 'Em 7 dias'],
          ['14', 'Em 14 dias'],
        ],
        '5',
      ),
    ),
    formBox(),
    h(
      'div',
      { class: 'actions-row' },
      h('button', { class: 'btn accent small', type: 'submit' }, 'Registrar contato feito'),
    ),
  );
  onSubmit(form, async (fd) => {
    await recordOutbound(m.id, {
      occurredAt: fd.get('occurredAt'),
      moveStage: fd.get('moveStage') === 'on',
      followUpDays: fd.get('followUpDays'),
    });
    s.open = null;
    s.notice = h('div', { class: 'box ok', role: 'status' }, 'Contato feito registrado.');
    s.dirty = false;
    render();
  });
  return form;
}

function newMessageForm(o, s, render) {
  const state = contactStateOf(o.id);
  const kinds = state.firstContact
    ? [...OPENING_KINDS, ...FOLLOWING_KINDS]
    : [...FOLLOWING_KINDS, ...OPENING_KINDS];
  const lastInbound = interactionsOf(o.id)
    .filter((i) => i.direction === 'inbound')
    .at(-1);
  const form = h(
    'form',
    { class: 'form inline-form' },
    h(
      'div',
      { class: 'grid-2' },
      field(
        'Tipo',
        select('kind', opt(MESSAGE_KIND_LABELS, kinds), lastInbound ? 'reply' : kinds[0]),
      ),
      field('Canal', select('channel', opt(MESSAGE_CHANNEL_LABELS, TEXT_CHANNELS), 'email'), {
        hint: state.firstContact
          ? 'Primeiro contato: só e-mail ou LinkedIn.'
          : 'WhatsApp só depois que a empresa escrever por lá.',
      }),
    ),
    field('Tom', select('tone', opt(MESSAGE_TONE_LABELS, TONES), 'consultative')),
    lastInbound
      ? h(
          'label',
          { class: 'check-item' },
          h('input', { type: 'checkbox', name: 'replyTo', value: lastInbound.id, checked: true }),
          h('span', {}, `Responder à última resposta (${formatWhen(lastInbound.occurredAt)})`),
        )
      : null,
    field('Pedido para o Claude (opcional)', area('instruction', '', { rows: 3, maxlength: 800 })),
    h('p', { class: 'small muted' }, 'Ou escreva você mesmo:'),
    field('Assunto (e-mail)', input('subject', '', { maxlength: 160 })),
    field('Texto', area('body', '', { rows: 8 })),
    formBox(),
    engineNote(),
    h(
      'div',
      { class: 'actions-row' },
      h(
        'button',
        {
          class: 'btn accent small',
          type: 'submit',
          name: 'how',
          value: 'ai',
          disabled: canRun() ? null : true,
        },
        'Escrever com o Claude',
      ),
      h(
        'button',
        { class: 'btn small', type: 'submit', name: 'how', value: 'manual' },
        'Salvar o que escrevi',
      ),
    ),
  );
  onSubmit(form, async (fd) => {
    const how = form.dataset.how || 'ai';
    const raw = {
      kind: fd.get('kind'),
      channel: fd.get('channel'),
      tone: fd.get('tone'),
      instruction: fd.get('instruction'),
      replyToInteractionId: fd.get('replyTo') || null,
      subject: fd.get('subject'),
      body: fd.get('body'),
    };
    if (how === 'manual') await writeMessage(o.id, raw);
    else await newMessage(o.id, raw);
    s.open = null;
    s.dirty = false;
    render();
  });
  form.addEventListener('click', (e) => {
    const b = e.target.closest('button[name="how"]');
    if (b) form.dataset.how = b.value;
  });
  return form;
}

function conversationCard(o, s, render) {
  const items = interactionsOf(o.id).slice().reverse();
  const blocked = Boolean(o.closedAt);
  return card(
    'Conversa',
    {
      desc: 'Contatos feitos, respostas recebidas e notas, do mais recente ao mais antigo. A resposta recebida fica guardada por 1 ano.',
      actions: blocked
        ? []
        : [
            toggle(s, render, 'inbound', 'Registrar resposta recebida', {
              cls: 'btn small accent',
            }),
            toggle(s, render, 'note', 'Nota'),
          ],
    },
    s.open === 'inbound' ? inboundForm(o, s, render) : null,
    s.open === 'note' ? noteForm(o, s, render) : null,
    items.length
      ? h(
          'div',
          { class: 'timeline' },
          items.map((i) => interactionItem(i, o, s, render)),
        )
      : emptyState(
          'Nenhum contato registrado',
          'Aprove uma mensagem, envie por fora e registre aqui.',
        ),
  );
}

function interactionItem(i, o, s, render) {
  const a = i.analysis;
  const blocked = o.closedAt || activeSuppression(o.companyId);
  return h(
    'article',
    { class: 'event' },
    h(
      'div',
      { class: 'when' },
      h('span', { class: 'date small' }, formatWhen(i.occurredAt)),
      h('span', { class: 'tag' }, INTERACTION_DIRECTION_LABELS[i.direction] || i.direction),
    ),
    h(
      'div',
      { class: 'body' },
      h(
        'span',
        { class: 'small muted' },
        MESSAGE_CHANNEL_LABELS[i.channel] || i.channel,
        i.subject ? ` · ${i.subject}` : '',
      ),
      h('div', { class: 'msg-body' }, i.direction === 'inbound' ? i.ownText || i.body : i.body),
      i.stopPhrase
        ? h(
            'div',
            { class: 'box bad' },
            `Pedido para parar detectado ("${i.stopPhrase}"): a empresa entrou em "Não contatar" e os follow-ups foram cancelados.`,
          )
        : null,
      a
        ? h(
            'div',
            { class: 'reading' },
            h(
              'p',
              {},
              badge(
                REPLY_CLASSIFICATION_LABELS[a.classification] || a.classification,
                CLASSIFICATION_TONES[a.classification] || '',
              ),
              ' ',
              h(
                'span',
                { class: 'small muted' },
                `confiança ${REPLY_CONFIDENCE_LABELS[a.confidence]?.toLowerCase() || a.confidence} · leitura do Claude (${a.promptVersion})`,
              ),
            ),
            h('p', {}, a.summary),
            a.uncertainty ? h('p', { class: 'small muted' }, `Dúvida: ${a.uncertainty}`) : null,
            a.alternatives?.length
              ? h(
                  'p',
                  { class: 'small muted' },
                  `Outras leituras: ${a.alternatives.map((c) => REPLY_CLASSIFICATION_LABELS[c] || c).join(', ')}`,
                )
              : null,
            h(
              'div',
              { class: 'pairs' },
              bulletPair('Objeções', a.objections),
              pair('Prazo citado', a.mentionedDeadline),
              bulletPair('Perguntas que faltam', a.qualifyingQuestions),
              pair('Próximo passo sugerido', a.nextStep),
              a.followUpInDays ? pair('Retomar em', plural(a.followUpInDays, 'dia', 'dias')) : null,
            ),
            !blocked && a.suggestedReply?.hasReply
              ? h(
                  'details',
                  { class: 'fold' },
                  h('summary', {}, 'Resposta sugerida'),
                  h('div', { class: 'msg-body' }, a.suggestedReply.body),
                  h(
                    'button',
                    {
                      type: 'button',
                      class: 'btn small',
                      onclick: () =>
                        act(
                          s,
                          render,
                          () => draftSuggestedReply(i.id),
                          'Rascunho criado em Mensagens. Revise e aprove antes de enviar.',
                        ),
                    },
                    'Usar como rascunho',
                  ),
                )
              : null,
          )
        : null,
      i.direction === 'inbound' && !a && !o.closedAt
        ? h(
            'div',
            { class: 'actions-row' },
            h(
              'button',
              {
                type: 'button',
                class: 'btn small',
                disabled: canRun() ? null : true,
                onclick: () => act(s, render, () => analyzeReply(i.id)),
              },
              'Ler com o Claude',
            ),
          )
        : null,
    ),
  );
}

function inboundForm(o, s, render) {
  const form = h(
    'form',
    { class: 'form inline-form' },
    h(
      'div',
      { class: 'grid-2' },
      field('Canal', select('channel', opt(MESSAGE_CHANNEL_LABELS, RECORD_CHANNELS), 'email')),
      field('Quando chegou', input('occurredAt', localNow(), { type: 'datetime-local' })),
    ),
    field('Assunto (opcional)', input('subject', '', { maxlength: 200 })),
    field('O que a empresa escreveu', area('text', '', { rows: 8 }), {
      required: true,
      hint: 'Cole a resposta. O texto citado (a nossa mensagem) é separado quando dá. Pedido para parar é honrado na hora.',
    }),
    h(
      'label',
      { class: 'check-item' },
      h('input', { type: 'checkbox', name: 'moveStage', checked: true }),
      h('span', {}, 'Mover para "Em conversa" (se ainda estiver antes)'),
    ),
    h(
      'label',
      { class: 'check-item' },
      h('input', {
        type: 'checkbox',
        name: 'analyze',
        checked: canRun() ? true : null,
        disabled: canRun() ? null : true,
      }),
      h('span', {}, 'Ler com o Claude depois de registrar'),
    ),
    formBox(),
    h(
      'div',
      { class: 'actions-row' },
      h('button', { class: 'btn accent small', type: 'submit' }, 'Registrar resposta'),
    ),
  );
  onSubmit(form, async (fd) => {
    const { interactionId, stop } = await recordInbound(o.id, {
      channel: fd.get('channel'),
      occurredAt: fd.get('occurredAt'),
      subject: fd.get('subject'),
      text: fd.get('text'),
      moveStage: fd.get('moveStage') === 'on',
    });
    s.open = null;
    s.notice = h(
      'div',
      { class: `box ${stop.matched ? 'bad' : 'ok'}`, role: 'status' },
      stop.matched
        ? `Resposta registrada. Pedido para parar detectado ("${stop.phrase}"): a empresa entrou em "Não contatar".`
        : 'Resposta registrada.',
    );
    if (!stop.matched && fd.get('analyze') === 'on' && canRun()) {
      try {
        await analyzeReply(interactionId);
      } catch (error) {
        s.notice = h(
          'div',
          { class: 'box warn' },
          `Resposta registrada, mas a leitura não começou: ${errorText(error)}`,
        );
      }
    }
    s.dirty = false;
    render();
  });
  return form;
}

function noteForm(o, s, render) {
  const form = h(
    'form',
    { class: 'form inline-form' },
    field('Nota', area('text', '', { rows: 3, maxlength: 2000 }), { required: true }),
    formBox(),
    h(
      'div',
      { class: 'actions-row' },
      h('button', { class: 'btn small accent', type: 'submit' }, 'Salvar nota'),
    ),
  );
  onSubmit(form, async (fd) => {
    await recordNote(o.id, { text: fd.get('text') });
    s.open = null;
    s.dirty = false;
    render();
  });
  return form;
}

function tasksCard(o, s, render) {
  const tasks = tasksOf(o.id);
  const open = tasks.filter((t) => t.status === 'open');
  const done = tasks
    .filter((t) => t.status !== 'open')
    .slice(-10)
    .reverse();
  const today = todayLocal();
  return card(
    'Follow-ups',
    {
      desc: 'O que fazer e quando. Encerrar a oportunidade ou entrar em "Não contatar" cancela os abertos.',
      actions:
        o.closedAt || activeSuppression(o.companyId)
          ? []
          : [toggle(s, render, 'task', 'Marcar follow-up', { cls: 'btn small accent' })],
    },
    s.open === 'task' ? taskForm(o, s, render) : null,
    open.length
      ? h(
          'div',
          { class: 'rows' },
          open.map((t) => {
            const day = isoDay(t.dueAt);
            return h(
              'div',
              { class: 'row-item' },
              h(
                'span',
                { class: 'main' },
                h('span', { class: 'title' }, t.title),
                h(
                  'span',
                  { class: 'sub' },
                  `${TASK_KIND_LABELS[t.kind] || t.kind} · ${formatDate(day)}`,
                ),
              ),
              day < today
                ? badge('Vencido', 'danger')
                : day === today
                  ? badge('Hoje', 'warning')
                  : null,
              h(
                'button',
                {
                  type: 'button',
                  class: 'btn small',
                  onclick: () => act(s, render, () => completeTask(t.id), 'Follow-up feito.'),
                },
                'Feito',
              ),
              h(
                'label',
                { class: 'inline-date' },
                h('span', { class: 'sr-only' }, 'Nova data'),
                h('input', {
                  type: 'date',
                  value: day,
                  onchange: (e) =>
                    act(
                      s,
                      render,
                      () => rescheduleTask(t.id, e.target.value),
                      'Follow-up remarcado.',
                    ),
                }),
              ),
              h(
                'button',
                {
                  type: 'button',
                  class: 'btn small ghost',
                  onclick: () => act(s, render, () => cancelTask(t.id), 'Follow-up cancelado.'),
                },
                'Cancelar',
              ),
            );
          }),
        )
      : emptyState('Nenhum follow-up aberto'),
    done.length
      ? h(
          'details',
          { class: 'fold' },
          h('summary', {}, `Concluídos e cancelados (${done.length})`),
          h(
            'ul',
            { class: 'bullets small' },
            done.map((t) =>
              h(
                'li',
                {},
                `${t.title} · ${TASK_STATUS_LABELS[t.status]}${t.cancelReason && t.cancelReason !== 'user' ? ` (${t.cancelReason === 'opt_out' ? 'Não contatar' : 'oportunidade encerrada'})` : ''} · ${formatWhen(t.completedAt)}`,
              ),
            ),
          ),
        )
      : null,
  );
}

function taskForm(o, s, render) {
  const inFive = todayLocal(new Date(Date.now() + 5 * 86400000));
  const form = h(
    'form',
    { class: 'form inline-form' },
    h(
      'div',
      { class: 'grid-2' },
      field('Tipo', select('kind', Object.entries(TASK_KIND_LABELS), 'follow_up')),
      field('Data', input('dueOn', inFive, { type: 'date' }), { path: 'dueOn' }),
    ),
    field('O que fazer', input('title', 'Retomar o contato', { maxlength: 160 }), {
      required: true,
    }),
    formBox(),
    h(
      'div',
      { class: 'actions-row' },
      h('button', { class: 'btn small accent', type: 'submit' }, 'Marcar'),
    ),
  );
  onSubmit(form, async (fd) => {
    await createTask(o.id, {
      kind: fd.get('kind'),
      title: fd.get('title'),
      dueOn: fd.get('dueOn'),
    });
    s.open = null;
    s.dirty = false;
    render();
  });
  return form;
}

/** Motivo sugerido quando a última resposta interpretada é recusa ou pedido para parar. */
const LOSS_BY_CLASSIFICATION = {
  refusal: 'declared_no_interest',
  stop_request: 'communication_restriction',
};

function stageCard(o, s, render) {
  const history = stagesOf(o.id).slice(0, 12);
  const suggestedLoss = s.open === 'stage' ? LOSS_BY_CLASSIFICATION[o.lastClassification] : null;
  // Motivo e detalhe só aparecem quando a etapa escolhida é "Perdida".
  const lossSlot = h(
    'div',
    { class: 'stack-tight' },
    field(
      'Motivo da perda',
      select(
        'lossCode',
        [['', 'Escolha o motivo'], ...Object.entries(LOSS_REASON_LABELS)],
        o.lossCode || suggestedLoss || '',
      ),
      {
        path: 'lossCode',
        hint: 'Recusa, orçamento e concorrente pedem a resposta da empresa registrada (resposta automática não conta); "sem resposta" pede ao menos dois contatos feitos e o prazo sem resposta, e não vale se a empresa recusou.',
      },
    ),
    field(
      'Detalhe do motivo (obrigatório em "Outro motivo")',
      input('lostReason', o.lossCode ? o.lossDetail || '' : o.lostReason || '', {
        maxlength: 300,
      }),
      { path: 'lostReason', hint: 'Fica guardado com o motivo; não entra em mensagem nenhuma.' },
    ),
  );
  const form = h(
    'form',
    { class: 'form' },
    field(
      'Etapa',
      select(
        'stage',
        STAGE_ORDER.map((k) => [k, OPPORTUNITY_STAGE_LABELS[k]]),
        s.open === 'stage' ? 'lost' : o.stage,
      ),
      {
        hint: 'Avançar pede o que a etapa supõe: contato feito registrado para "Contatada"; resposta da empresa registrada para conversa, reunião, proposta e venda.',
      },
    ),
    lossSlot,
    formBox(),
    h(
      'div',
      { class: 'actions-row' },
      h('button', { class: 'btn small accent', type: 'submit' }, 'Mudar etapa'),
    ),
  );
  const stageSelect = form.querySelector('select[name="stage"]');
  const syncLoss = () => {
    lossSlot.hidden = stageSelect.value !== 'lost';
  };
  syncLoss();
  stageSelect.addEventListener('change', () => {
    syncLoss();
    if (!lossSlot.hidden) lossSlot.querySelector('select')?.focus();
  });
  onSubmit(form, async (fd) => {
    const lost = fd.get('stage') === 'lost';
    const text = await changeStage(o.id, fd.get('stage'), {
      lostReason: lost ? fd.get('lostReason') : '',
      lossCode: lost ? fd.get('lossCode') || null : null,
    });
    s.open = null;
    s.notice = h('div', { class: 'box ok', role: 'status' }, text);
    s.dirty = false;
    render();
  });
  return card(
    'Etapa',
    {
      desc: 'Ganha e Perdida encerram a oportunidade; mudar de volta para uma etapa aberta reabre.',
    },
    form,
    history.length
      ? h(
          'ul',
          { class: 'bullets small' },
          history.map((x) =>
            h(
              'li',
              {},
              `${formatWhen(x.at)}: ${x.from ? `${OPPORTUNITY_STAGE_LABELS[x.from]} → ` : ''}${OPPORTUNITY_STAGE_LABELS[x.to]}${x.reason ? ` (${x.reason})` : ''}`,
            ),
          ),
        )
      : null,
  );
}

function detailsCard(o, s, render) {
  const form = h(
    'form',
    { class: 'form' },
    field(
      'Prioridade',
      select('priority', Object.entries(OPPORTUNITY_PRIORITY_LABELS), o.priority || 'medium'),
    ),
    field('Próximo passo', input('nextAction', o.nextAction || '', { maxlength: 200 })),
    field('Para quando', input('nextActionDueOn', isoDay(o.nextActionDueAt), { type: 'date' }), {
      path: 'nextActionDueOn',
    }),
    field(
      'Valor estimado (R$)',
      input('valueEstimate', centsToBrl(o.valueEstimateCents), { inputmode: 'decimal' }),
      {
        path: 'valueEstimate',
        hint: 'Só com uma base real (nunca inventado).',
      },
    ),
    field('De onde vem o valor', input('valueBasis', o.valueBasis || '', { maxlength: 300 }), {
      path: 'valueBasis',
    }),
    formBox(),
    h(
      'div',
      { class: 'actions-row' },
      h('button', { class: 'btn small accent', type: 'submit' }, 'Salvar detalhes'),
    ),
  );
  onSubmit(form, async (fd) => {
    const text = await updateOpportunity(o.id, Object.fromEntries(fd));
    s.dirty = false;
    s.notice = h('div', { class: 'box ok', role: 'status' }, text);
    render();
  });
  return card(
    'Detalhes',
    {
      desc:
        o.valueEstimateCents != null
          ? `Valor estimado: ${formatBrl(o.valueEstimateCents)} (${o.valueBasis}).`
          : 'Prioridade, próximo passo e valor.',
    },
    form,
  );
}

function suppressionCard(o, s, render) {
  const active = activeSuppression(o.companyId);
  const history = suppressionsOf(o.companyId);
  let form;
  if (active && LOCKED_SUPPRESSION_REASONS.includes(active.reason)) {
    form = h(
      'div',
      {},
      h(
        'p',
        {},
        `Desde ${formatWhen(active.createdAt)}: ${SUPPRESSION_REASON_LABELS[active.reason]}${active.note ? ` (${active.note})` : ''}.`,
      ),
      h(
        'p',
        { class: 'small muted' },
        'Pedido com base na lei (exclusão ou oposição): o app não retira este registro.',
      ),
    );
  } else if (active) {
    form = h(
      'form',
      { class: 'form' },
      h(
        'p',
        {},
        `Desde ${formatWhen(active.createdAt)}: ${SUPPRESSION_REASON_LABELS[active.reason]}${active.note ? ` (${active.note})` : ''}.`,
      ),
      field('Por que retirar', area('liftReason', '', { rows: 2, maxlength: 300 }), {
        hint: 'Só retire com motivo claro, por exemplo: a empresa voltou a escrever pedindo contato.',
        required: true,
      }),
      formBox(),
      h(
        'div',
        { class: 'actions-row' },
        h('button', { class: 'btn small danger', type: 'submit' }, 'Retirar "Não contatar"'),
      ),
    );
    onSubmit(form, async (fd) => {
      await liftSuppression(active.id, fd.get('liftReason'));
      s.dirty = false;
      s.notice = h('div', { class: 'box ok', role: 'status' }, '"Não contatar" retirado.');
      render();
    });
  } else {
    form = h(
      'form',
      { class: 'form' },
      field(
        'Motivo',
        select('reason', [['', 'Escolha…'], ...Object.entries(SUPPRESSION_REASON_LABELS)], ''),
      ),
      field('Observação (opcional)', input('note', '', { maxlength: 300 })),
      formBox(),
      h(
        'div',
        { class: 'actions-row' },
        h('button', { class: 'btn small danger', type: 'submit' }, 'Não contatar esta empresa'),
      ),
    );
    onSubmit(form, async (fd) => {
      await suppressCompany(o.companyId, { reason: fd.get('reason'), note: fd.get('note') });
      s.dirty = false;
      s.notice = h(
        'div',
        { class: 'box ok', role: 'status' },
        'A empresa entrou em "Não contatar". Os follow-ups abertos foram cancelados.',
      );
      render();
    });
  }
  return card(
    'Não contatar',
    {
      desc: 'Conferido na aprovação e no registro do contato. Pedido para parar numa resposta entra aqui na hora.',
    },
    form,
    history.filter((x) => x.liftedAt).length
      ? h(
          'details',
          { class: 'fold' },
          h('summary', {}, 'Histórico'),
          h(
            'ul',
            { class: 'bullets small' },
            history.map((x) =>
              h(
                'li',
                {},
                `${formatWhen(x.createdAt)}: ${SUPPRESSION_REASON_LABELS[x.reason]}${x.liftedAt ? ` · retirado em ${formatWhen(x.liftedAt)} (${x.liftReason})` : ' · em vigor'}`,
              ),
            ),
          ),
        )
      : null,
  );
}

// ---------------------------------------------------------------------------------------------
// Preparar abordagem (#abordagem-<empresa>)
// ---------------------------------------------------------------------------------------------

function approachView(s, render) {
  const company = companyById(s.route.param);
  const back = company ? [hrefFor('empresa', company.id), company.name] : ['#empresas', 'Empresas'];
  const head = pageHead({
    back,
    title: 'Preparar abordagem',
    sub: company
      ? `${company.name}: o Claude escreve a estratégia e o primeiro rascunho a partir do dossiê. Você revisa, edita e aprova; nada é enviado pelo app.`
      : '',
  });
  if (!company) return [head, emptyState('Empresa não encontrada')];
  if (s.dossierFor !== company.id) {
    s.dossierFor = company.id;
    s.dossier = undefined;
    latestDossier(company.id)
      .then((d) => {
        s.dossier = d;
        render();
      })
      .catch(() => {
        s.dossier = null;
        render();
      });
  }
  const sup = activeSuppression(company.id);
  const running = runningBox('abordagem', null, company.id);
  const open = openOpportunityFor(company.id);
  const top = [head, s.notice, running];
  if (sup)
    return [
      ...top,
      h(
        'div',
        { class: 'box bad', role: 'alert' },
        `Esta empresa está em "Não contatar" (${SUPPRESSION_REASON_LABELS[sup.reason]}). Nada pode ser preparado para ela.`,
      ),
    ];
  if (s.dossier === undefined) return [...top, loading('Lendo o dossiê…')];
  if (!s.dossier)
    return [
      ...top,
      emptyState(
        'Investigue a empresa primeiro',
        'A abordagem sai do dossiê: acontecimentos, evidências com fonte e a tese.',
        h('a', { class: 'btn accent', href: hrefFor('empresa', company.id) }, 'Ir para a empresa'),
      ),
    ];
  const opts = approachOptions(s.dossier, company);
  const basisText = { sufficient: 'suficiente', limited: 'limitada', insufficient: 'insuficiente' }[
    opts.basis.basis
  ];
  // Retenção de contato (a investigação achou pedido de não contato ou restrição): nada sai até
  // você decidir no dossiê.
  if (opts.hold)
    return [
      ...top,
      h(
        'div',
        { class: 'box bad', role: 'alert' },
        h('strong', {}, 'Contato retido. '),
        holdText(opts.hold),
        ' ',
        h('a', { href: hrefFor('empresa', company.id) }, 'Decidir no dossiê da empresa'),
      ),
    ];
  const blocked = opts.strategic && !opts.strategic.gate.allowed;
  return [
    ...top,
    opts.priorRefusal
      ? h(
          'div',
          { class: 'box warn', role: 'status' },
          h('strong', {}, 'Esta empresa já disse não. '),
          `A última oportunidade foi perdida por "${opts.priorRefusal.label.toLowerCase()}"${opts.priorRefusal.at ? ` em ${formatDay(opts.priorRefusal.at)}` : ''}. Aborde de novo só se algo mudou desde então e diga isso na mensagem.`,
        )
      : null,
    open
      ? h(
          'div',
          { class: 'box', role: 'status' },
          'Já há uma oportunidade aberta para esta empresa: a estratégia nova entra nela. ',
          h('a', { href: hrefFor('oportunidade', open.id) }, 'Abrir a oportunidade'),
        )
      : null,
    card(
      'Base do dossiê',
      {
        desc: `Investigação de ${formatWhen(s.dossier.finishedAt || s.dossier.createdAt)} · ${plural(opts.basis.usableClaimIds.length, 'evidência citável', 'evidências citáveis')} de ${opts.claims.length}.`,
      },
      h(
        'p',
        {},
        'Base: ',
        badge(
          basisText,
          opts.basis.basis === 'insufficient'
            ? 'danger'
            : opts.basis.basis === 'limited'
              ? 'warning'
              : 'success',
        ),
      ),
      opts.basis.gaps.length
        ? h(
            'ul',
            { class: 'bullets small' },
            opts.basis.gaps.map((g) => h('li', {}, g)),
          )
        : null,
      strategicNote(opts.strategic),
    ),
    blocked
      ? emptyState(
          'Abordagem não liberada',
          'O dossiê não deixa preparar a abordagem desta empresa. Se algo mudou, investigue de novo.',
          h('a', { class: 'btn', href: hrefFor('empresa', company.id) }, 'Ir para a empresa'),
        )
      : approachForm(company, opts, s, render),
  ];
}

/** O que o dossiê estratégico decidiu para a abordagem (só investigações com analise/v2). */
function strategicNote(strategic) {
  if (!strategic) return null;
  const { dossier, gate } = strategic;
  const decision = PROSPECT_DECISION_LABELS[dossier.qualification.decision];
  if (!gate.allowed)
    return h(
      'div',
      { class: 'box warn', role: 'status' },
      h('strong', {}, `${decision}. `),
      gate.message,
    );
  return h(
    'div',
    { class: gate.exploratory ? 'box' : 'stack-tight' },
    h(
      'p',
      {},
      `Decisão do dossiê: ${decision} · Tipo de abordagem: ${APPROACH_DEPTH_LABELS[gate.depth].toLowerCase()} · Estilo: ${(APPROACH_STYLE_LABELS[gate.style] || '').toLowerCase()} · Com quem falar: ${INTERLOCUTOR_FUNCTION_LABELS[dossier.approach.interlocutor].toLowerCase()}`,
    ),
    h('p', { class: 'small muted' }, gate.message),
    gate.exploratory
      ? h(
          'p',
          { class: 'small' },
          'Por isso o modo fica em "abrir uma conversa", sem oferta nem ângulo da tese.',
        )
      : null,
  );
}

function approachForm(company, opts, s, render) {
  const profiles = opts.profiles;
  const exploratory = Boolean(opts.strategic?.gate.exploratory && !opts.strategic.prior);
  const state = { profileId: profiles.find((p) => p.thesis)?.profile.id || profiles[0].profile.id };
  const activeOffers = store.strategy.offers.filter((o) => o.status === 'active' && !o.isDemo);
  const live = h('div', { 'aria-live': 'polite' });
  const gateSlot = h('div', {});
  const anglesSlot = h('div', {});
  const famSlot = h('div', {});
  const form = h(
    'form',
    { class: 'form' },
    profiles.length > 1
      ? field(
          'Em nome de',
          select(
            'profileId',
            profiles.map((p) => [p.profile.id, p.profile.name]),
            state.profileId,
          ),
          {
            hint: 'A investigação ligou a empresa a este perfil comercial; os catálogos nunca se misturam.',
          },
        )
      : h('input', { type: 'hidden', name: 'profileId', value: state.profileId }),
    h(
      'fieldset',
      { class: 'fieldset' },
      h('legend', {}, 'O que propor'),
      Object.entries(MODE_LABELS).map(([value, label], i) =>
        h(
          'label',
          { class: 'check-item' },
          h('input', {
            type: 'radio',
            name: 'mode',
            value,
            // Exploratória: só a conversa, sem oferta nem proposta (o serviço também força).
            checked: (exploratory ? value === 'conversation' : i === 0) ? true : null,
            disabled: exploratory && value !== 'conversation' ? true : null,
          }),
          h('span', {}, label),
        ),
      ),
    ),
    anglesSlot,
    famSlot,
    activeOffers.length
      ? field(
          'Oferta da Estratégia (opcional)',
          select(
            'offerId',
            [
              ['', 'Nenhuma: a proposta sai da tese e do catálogo'],
              ...activeOffers.map((o) => [o.id, offerName(o)]),
            ],
            '',
          ),
          {
            hint: 'Com oferta, a prontidão dela (rubrica, score, ICP, cases) também precisa estar completa.',
          },
        )
      : h('input', { type: 'hidden', name: 'offerId', value: '' }),
    h(
      'div',
      { class: 'grid-2' },
      field(
        'Tipo do rascunho',
        select('kind', opt(MESSAGE_KIND_LABELS, OPENING_KINDS), 'initial_email'),
        {
          hint: 'E-mail inicial ou mensagem curta (nota do LinkedIn).',
        },
      ),
      field('Tom', select('tone', opt(MESSAGE_TONE_LABELS, TONES), 'consultative')),
    ),
    field('Pedido para o Claude (opcional)', area('instruction', '', { rows: 3, maxlength: 800 }), {
      hint: 'Foco, tom ou tamanho. Não muda as regras: nada inventado, nada de dados pessoais.',
    }),
    field('Observação na proposta (opcional)', input('note', '', { maxlength: 400 })),
    gateSlot,
    live,
    formBox(),
    engineNote(),
    h(
      'div',
      { class: 'actions-row' },
      h(
        'button',
        {
          class: 'btn accent',
          type: 'submit',
          disabled: canRun() && opts.strategic?.gate.allowed !== false ? null : true,
        },
        'Preparar com o Claude',
      ),
    ),
  );

  const current = () => {
    const fd = new FormData(form);
    return {
      profileId: fd.get('profileId'),
      mode: fd.get('mode') || 'recommended',
      choice: fd.get('choice') || null,
      families: checkedValues(form, 'families'),
      offerId: fd.get('offerId') || '',
    };
  };

  const paint = () => {
    const c = current();
    const p = profiles.find((x) => x.profile.id === c.profileId) || profiles[0];
    const conversation = c.mode === 'conversation';
    if (anglesSlot.dataset.for !== p.profile.id) {
      anglesSlot.dataset.for = p.profile.id;
      anglesSlot.replaceChildren(
        p.angles.length
          ? h(
              'fieldset',
              { class: 'fieldset' },
              h('legend', {}, 'Ângulo da tese'),
              p.thesis
                ? h(
                    'p',
                    { class: 'small muted' },
                    `${THESIS_RECOMMENDATION_LABELS[p.thesis.recommendation]}: ${p.thesis.recommendationReason}`,
                  )
                : null,
              p.angles.map((a, i) =>
                h(
                  'label',
                  { class: 'check-item angle' },
                  h('input', {
                    type: 'radio',
                    name: 'choice',
                    value: a.choice,
                    checked: i === 0 ? true : null,
                  }),
                  h(
                    'span',
                    {},
                    h('strong', {}, `${CHOICE_LABELS[a.choice]}: ${a.title}`),
                    a.context ? h('span', { class: 'small muted' }, ` — ${a.context}`) : '',
                    h(
                      'span',
                      { class: 'small' },
                      h('br'),
                      `Proposta: ${a.recommendation.title}`,
                      a.recommendation.services.length
                        ? ` (${a.recommendation.services.join(', ')})`
                        : '',
                    ),
                  ),
                ),
              ),
            )
          : h(
              'p',
              { class: 'small muted' },
              p.serviceBlockers[0] ||
                'Sem ângulo da tese para este perfil: só dá para abrir uma conversa.',
            ),
      );
      famSlot.replaceChildren(
        h(
          'fieldset',
          { class: 'fieldset fam' },
          h('legend', {}, 'Frentes (para ajustar)'),
          checks(
            'families',
            p.families.map((f) => [f.code, `${f.code} · ${f.name}`]),
            [],
            { columns: 2 },
          ),
        ),
      );
    }
    // Os ângulos acabaram de ser desenhados: o escolhido só existe no formulário agora.
    const now = current();
    anglesSlot.hidden = conversation;
    famSlot.hidden = c.mode !== 'custom';
    const offerSelect = form.querySelector('select[name="offerId"]');
    if (offerSelect) offerSelect.closest('.field').hidden = conversation;
    const blockers = proposalBlockers(p, now.mode, conversation ? null : now.choice, now.families);
    live.replaceChildren(
      ...(blockers.length
        ? [
            h(
              'div',
              { class: 'box warn' },
              h('strong', {}, 'Ainda não dá para preparar:'),
              h(
                'ul',
                {},
                blockers.map((b) => h('li', {}, b)),
              ),
            ),
          ]
        : []),
    );
    const gate = gateOf(conversation ? null : now.offerId || null);
    gateSlot.replaceChildren(
      ...(gate.ready
        ? []
        : [
            gatePanel(gate, {
              title: 'Conformidade para abordar',
              readyText: '',
              blockedText: 'Sem isto, a abordagem não é preparada.',
            }),
          ]),
    );
  };
  form.addEventListener('change', paint);
  onSubmit(form, async (fd) => {
    const c = current();
    await prepareApproach(company.id, {
      ...c,
      kind: fd.get('kind'),
      tone: fd.get('tone'),
      instruction: fd.get('instruction'),
      note: fd.get('note'),
    });
    s.notice = null;
    s.dirty = false;
    render();
  });
  paint();
  return card(
    'O que preparar',
    {
      desc: 'Propor serviço exige tese que recomende abordar e evidência citável no ângulo; abrir uma conversa só depende da base do dossiê.',
    },
    form,
  );
}

const SCREENS = {
  conversas: toSend,
  'conversas-andamento': inProgress,
  'conversas-funil': funnelView,
  aprovacoes: approvalsView,
  oportunidade: opportunityView,
  abordagem: approachView,
};
