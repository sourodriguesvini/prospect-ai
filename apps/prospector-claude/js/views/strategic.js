// Dossiê estratégico (analise/v2, doc 19, Parte 18): resumo executivo no topo e as partes em
// profundidade progressiva, fechadas por padrão. Só desenha; a base de cada conclusão, o desfecho
// das hipóteses, a decisão e a abordagem já vêm conferidos pelas regras do domínio.
import {
  APPROACH_DEPTH_LABELS,
  APPROACH_STYLE_LABELS,
  BASIS_LABELS,
  BUSINESS_MODEL_LABELS,
  CHANNEL_KIND_LABELS,
  CHANNEL_ROLE_LABELS,
  COMPETITOR_CATEGORY_LABELS,
  CONTACT_OBJECTIVE_LABELS,
  DEMAND_CLASS_LABELS,
  DIAGNOSIS_AREA_LABELS,
  ELIMINATORY_RULE_LABELS,
  FINDING_KIND_LABELS,
  GEO_DIMENSION_LABELS,
  GeoDimensionKey,
  GROWTH_KIND_LABELS,
  HYPOTHESIS_OUTCOME_LABELS,
  HYPOTHESIS_STATUS_LABELS,
  INTERLOCUTOR_FUNCTION_LABELS,
  MARKET_REACH_LABELS,
  MARKET_SCOPE_LABELS,
  MATURITY_AREA_LABELS,
  NEXT_ACTION_LABELS,
  OFFERING_KIND_LABELS,
  OPERATION_TYPE_LABELS,
  OUTSIDE_CAPABILITY_LABELS,
  OVERLAP_AXIS_LABELS,
  PRICE_POSITIONING_LABELS,
  PROSPECT_DECISION_LABELS,
  QUALIFICATION_LABELS,
  RADIUS_KIND_LABELS,
  RELATIVE_LEVEL_LABELS,
  REVENUE_MODEL_LABELS,
  SALES_PRESENCE_LABELS,
  SPECIALIST_LENS_LABELS,
  VIABILITY_VARIABLE_LABELS,
  VIABILITY_VERDICT_LABELS,
} from '../vendor/dominio.js';
import { LEVEL_BARS, LEVELS, SOLUTIONS } from '../lib/catalog.js';
import { formatDate, formatWhen, h, link } from '../lib/dom.js';

const BASIS_TONE = { confirmed: 'opened', hypothetical: 'seen' };
/** Nível no feminino (confiança, complexidade). */
const FEM = { high: 'alta', medium: 'média', low: 'baixa', unknown: 'indeterminada' };
const SPEED = { fast: 'rápida', medium: 'média', slow: 'lenta', unknown: 'indeterminada' };
const DENSITY = { short: 'curta', contextual: 'contextual' };
const BY = {
  analysis: 'análise',
  review: 'revisão crítica',
  rules: 'regras do app',
  user: 'você',
};
const OUTCOME_TONE = { relevant: 'success', conditional: 'warning', validate: 'warning' };

const labelsOf = (values, labels) => values.map((v) => labels[v] || v).join(' · ');

/** Base declarada da conclusão e as evidências citadas (E1, E2…). */
function basisLine(item) {
  if (!item) return null;
  return h(
    'span',
    { class: 'source' },
    h('span', { class: `check ${BASIS_TONE[item.basis] || ''}` }, BASIS_LABELS[item.basis]),
    item.evidence?.length
      ? h(
          'span',
          {},
          'evidências ',
          item.evidence.map((ref, i) => [i ? ', ' : '', refButton(ref)]),
        )
      : null,
  );
}

/** Leva à evidência citada na lista do dossiê (se o filtro de tipo não a esconde). */
function refButton(ref) {
  return h(
    'button',
    {
      class: 'linkish',
      type: 'button',
      'aria-label': `Ir para a evidência ${ref}`,
      onclick: () => {
        const target = document.getElementById(`ev-${ref}`);
        if (!target) return;
        target.scrollIntoView({ block: 'center' });
        target.focus({ preventScroll: true });
      },
    },
    ref,
  );
}

const based = (item) =>
  item ? h('div', { class: 'stack-tight' }, h('p', {}, item.text), basisLine(item)) : null;

function pairOf(label, ...value) {
  const kids = value.flat().filter((v) => v != null && v !== '');
  if (!kids.length) return null;
  return h('div', { class: 'pair' }, h('span', { class: 'k' }, label), h('div', {}, ...kids));
}

function listOf(label, items, render = (x) => x) {
  if (!items?.length) return null;
  return h(
    'div',
    { class: 'pair' },
    h('span', { class: 'k' }, label),
    h(
      'ul',
      { class: 'bullets' },
      items.map((x) => h('li', {}, render(x))),
    ),
  );
}

function part(title, aside, ...kids) {
  return h(
    'details',
    { class: 'strategic' },
    h('summary', {}, title, aside ? h('span', { class: 'muted small' }, ` · ${aside}`) : null),
    h('div', { class: 'strategic-body' }, ...kids),
  );
}

const empty = (text) => h('p', { class: 'muted' }, text);

// -----------------------------------------------------------------------------
// Topo: decisão e resumo executivo
// -----------------------------------------------------------------------------

export const decisionLabel = (s) => PROSPECT_DECISION_LABELS[s.qualification.decision];

export function executiveSummary(s) {
  const m = s.summary;
  return h(
    'section',
    { class: 'block' },
    h(
      'header',
      {},
      h('h2', {}, 'Resumo executivo'),
      h('span', { class: 'muted small' }, `confiança ${FEM[m.confidence]}`),
    ),
    h(
      'div',
      { class: 'pairs' },
      pairOf('Decisão', `${decisionLabel(s)}. ${s.qualification.reason}`),
      pairOf('Próxima ação', NEXT_ACTION_LABELS[m.nextAction]),
      pairOf('Por que merece atenção', m.whyAttention),
      pairOf('Oportunidade', m.opportunity),
      pairOf('Evidência principal', m.evidence),
      pairOf('Valor potencial', m.potentialValue),
      pairOf('Solução', m.solution),
      pairOf('Como abordar', m.howToApproach),
    ),
  );
}

// -----------------------------------------------------------------------------
// Partes em profundidade progressiva
// -----------------------------------------------------------------------------

function qualificationPart(q) {
  const factor = (f) => [f.text, f.evidence.length ? ` (${f.evidence.join(', ')})` : ''];
  return part(
    'Qualificação e decisão',
    `${PROSPECT_DECISION_LABELS[q.decision]} · ${DEMAND_CLASS_LABELS[q.demand].toLowerCase()}`,
    h('p', {}, h('strong', {}, `${PROSPECT_DECISION_LABELS[q.decision]}: `), q.reason),
    h(
      'div',
      { class: 'dims' },
      q.dimensions.map((d) =>
        h(
          'div',
          { class: 'dim' },
          h('span', { class: 'k muted small' }, QUALIFICATION_LABELS[d.key]),
          h(
            'span',
            { class: 'meter', 'aria-hidden': 'true' },
            [1, 2, 3].map((n) => h('i', { class: n <= (LEVEL_BARS[d.level] || 0) ? 'on' : '' })),
          ),
          h('span', { class: 'lvl' }, LEVELS[d.level]),
          h('span', { class: 'small' }, d.reason),
          d.evidence.length ? h('span', { class: 'small muted' }, d.evidence.join(', ')) : null,
        ),
      ),
    ),
    h(
      'div',
      { class: 'pairs' },
      pairOf('Demanda', `${DEMAND_CLASS_LABELS[q.demand]}. ${q.demandReason}`),
      q.outsideCapability
        ? pairOf(
            'Fora das competências cadastradas',
            `${OUTSIDE_CAPABILITY_LABELS[q.outsideCapability.route]}: ${q.outsideCapability.reason}`,
          )
        : null,
      listOf('Pesa a favor', q.positives, factor),
      listOf('Pesa contra', q.negatives, factor),
      listOf('Não se sabe', q.unknowns, factor),
      listOf(
        'Impedimentos encontrados',
        q.eliminatory,
        (e) =>
          `${ELIMINATORY_RULE_LABELS[e.rule]}: ${e.detail}${e.source === 'system' ? ' (registro do app)' : ''}`,
      ),
    ),
  );
}

function alternativeLine(a) {
  if (a.noAction)
    return [
      h('strong', {}, a.title),
      `: ${a.benefits} `,
      h('span', { class: 'small muted' }, 'alternativa de não fazer nada agora'),
    ];
  const bits = [
    `encaixe ${LEVELS[a.fit].toLowerCase()}`,
    `complexidade ${FEM[a.complexity]}`,
    `investimento relativo ${RELATIVE_LEVEL_LABELS[a.relativeInvestment].toLowerCase()}`,
    `validação ${SPEED[a.validationSpeed]}`,
  ];
  return [
    h('strong', {}, a.title),
    a.catalogId
      ? ` (${SOLUTIONS[a.catalogId]?.name || 'oferta cadastrada'})`
      : ' (fora do catálogo)',
    `: ${a.benefits} `,
    h('span', { class: 'small muted' }, bits.join(' · ')),
    a.risks.length ? h('div', { class: 'small' }, `Riscos: ${a.risks.join('; ')}`) : null,
    a.dependencies.length
      ? h('div', { class: 'small' }, `Depende de: ${a.dependencies.join('; ')}`)
      : null,
    a.evidenceNeeded.length
      ? h('div', { class: 'small' }, `Para validar: ${a.evidenceNeeded.join('; ')}`)
      : null,
  ];
}

function hypothesisCard(x, principalId) {
  const v = x.viability;
  const known = v.items.filter((i) => i.status === 'known');
  const toObtain = v.items.filter((i) => i.status === 'to_obtain');
  return h(
    'li',
    { class: 'claim' },
    h(
      'div',
      { class: 'top-line' },
      h('span', { class: 'kind' }, x.id === principalId ? `${x.id} · principal` : x.id),
      h('span', {}, DIAGNOSIS_AREA_LABELS[x.area]),
      x.growthKind ? h('span', {}, GROWTH_KIND_LABELS[x.growthKind]) : null,
      h(
        'span',
        { class: `pill ${OUTCOME_TONE[x.outcome] || ''}` },
        HYPOTHESIS_OUTCOME_LABELS[x.outcome],
      ),
      h('span', {}, HYPOTHESIS_STATUS_LABELS[x.status]),
      h('span', {}, `impacto ${LEVELS[x.impact].toLowerCase()}`),
    ),
    h('p', {}, h('strong', {}, 'Problema provável: '), x.problem),
    h('p', { class: 'small' }, h('strong', {}, 'O que se observou: '), x.observation),
    basisLine(x),
    h('div', { class: 'pairs' }, pairOf('Próxima ação', x.nextAction)),
    // O resto fica numa dobra: o cartão mostra à vista só o que decide.
    h(
      'details',
      {},
      h('summary', { class: 'small' }, 'Causas, alternativas e viabilidade'),
      h(
        'div',
        { class: 'pairs' },
        listOf('Outras causas possíveis', x.alternativeCauses),
        listOf('O que falta saber', x.missingInfo),
        listOf('Consequências se for verdade', x.consequences),
        listOf('Sinais contrários', x.counterEvidence, (c) => [c.text, ' ', basisLine(c)]),
      ),
      listOf('Alternativas de solução', x.alternatives, alternativeLine),
      h(
        'div',
        { class: 'pairs' },
        pairOf('Viabilidade', VIABILITY_VERDICT_LABELS[v.verdict]),
        listOf('Dados conhecidos', known, (i) => [
          `${VIABILITY_VARIABLE_LABELS[i.variable]}: ${i.value} `,
          basisLine(i),
        ]),
        toObtain.length
          ? pairOf(
              'A obter',
              toObtain.map((i) => VIABILITY_VARIABLE_LABELS[i.variable]).join(' · '),
            )
          : null,
        listOf('Cenários', v.scenarios, (s) => `Se ${s.condition}, então ${s.consequence}`),
      ),
    ),
    x.history.length
      ? h(
          'details',
          {},
          h('summary', { class: 'small' }, 'Histórico desta hipótese'),
          h(
            'ul',
            { class: 'bullets small' },
            x.history.map((e) =>
              h(
                'li',
                {},
                `${formatWhen(e.at)} · ${BY[e.by]} · ${HYPOTHESIS_OUTCOME_LABELS[e.outcome]}: ${e.reason}`,
              ),
            ),
          ),
        )
      : null,
  );
}

const VERDICT_COUNT = [
  ['sustains', 'sustentada(s)'],
  ['weakens', 'enfraquecida(s)'],
  ['refutes', 'refutada(s)'],
];

/**
 * Revisão adversarial (revisao/v1): o que já se sabe dela e, quando dá, o botão para pedir.
 * @param review o campo review da análise, se houver
 * @param ui {onStart, running, disabled} de quem desenha a tela
 */
function reviewBox(s, review, ui = {}) {
  if (!s.hypotheses.length) return null;
  if (review?.status === 'done') {
    const counts = VERDICT_COUNT.map(([key, label]) => [
      review.challenges.filter((c) => c.verdict === key).length,
      label,
    ])
      .filter(([n]) => n)
      .map(([n, label]) => `${n} ${label}`);
    return h(
      'div',
      { class: 'box' },
      h(
        'p',
        {},
        h('strong', {}, 'Revisão crítica: '),
        `${counts.join(', ') || 'sem veredito'} em ${formatWhen(review.finishedAt)}.`,
      ),
      review.decisionBefore && review.decisionAfter
        ? h(
            'p',
            {},
            review.decisionBefore === review.decisionAfter
              ? `A decisão continua "${PROSPECT_DECISION_LABELS[review.decisionAfter]}".`
              : `A decisão passou de "${PROSPECT_DECISION_LABELS[review.decisionBefore]}" para "${PROSPECT_DECISION_LABELS[review.decisionAfter]}".`,
          )
        : null,
      review.notes
        ? h('p', { class: 'small muted' }, `Observações da revisão: ${review.notes}`)
        : null,
    );
  }
  if (ui.running)
    return h(
      'div',
      { class: 'box', role: 'status', 'aria-live': 'polite' },
      h('p', {}, 'Revisando as hipóteses com o Claude Code (de 2 a 5 minutos).'),
      ui.onCancel
        ? h(
            'button',
            { class: 'btn ghost small', type: 'button', onclick: ui.onCancel },
            'Cancelar a revisão',
          )
        : null,
    );
  return h(
    'div',
    { class: 'box' },
    h(
      'p',
      { class: 'small' },
      'Revisão crítica: outro Claude, que não escreveu estas hipóteses, procura outras causas, sinais contrários e exagero de quem vende. Ela só pode enfraquecer o dossiê. Leva de 2 a 5 minutos e conta no limite da sua assinatura.',
    ),
    review && review.status !== 'done'
      ? h(
          'p',
          { class: 'small muted' },
          `A última tentativa não terminou${review.error ? `: ${review.error}` : '.'}`,
        )
      : null,
    ui.onStart
      ? h(
          'button',
          {
            class: 'btn small',
            type: 'button',
            disabled: ui.disabled,
            'aria-describedby': ui.disabled && ui.reason ? 'review-reason' : null,
            onclick: (event) => {
              event.currentTarget.disabled = true;
              ui.onStart();
            },
          },
          'Revisar as hipóteses',
        )
      : null,
    ui.onStart && ui.disabled && ui.reason
      ? h('p', { id: 'review-reason', class: 'small muted' }, ui.reason)
      : null,
  );
}

function hypothesesPart(s, review, ui) {
  return part(
    'Hipóteses de problema',
    s.hypotheses.length
      ? `${s.hypotheses.length} · ${review?.status === 'done' ? 'revisadas' : 'ainda sem revisão crítica'}`
      : null,
    reviewBox(s, review, ui),
    s.hypotheses.length
      ? h(
          'ul',
          { class: 'evidence' },
          s.hypotheses.map((x) => hypothesisCard(x, s.principalId)),
        )
      : empty('Nenhuma hipótese se sustentou com o que foi encontrado.'),
    s.hypotheses.length && !s.principalId
      ? h('p', { class: 'small muted' }, 'Nenhuma hipótese ficou como principal.')
      : null,
  );
}

function diagnosisPart(s) {
  const byArea = new Map();
  for (const f of s.diagnosis) byArea.set(f.area, [...(byArea.get(f.area) || []), f]);
  return part(
    'Diagnóstico',
    s.diagnosis.length ? `${byArea.size} área(s)` : null,
    s.diagnosis.length
      ? h(
          'div',
          { class: 'pairs' },
          [...byArea].map(([area, items]) =>
            listOf(DIAGNOSIS_AREA_LABELS[area], items, (f) => [
              h('strong', {}, `${FINDING_KIND_LABELS[f.kind]}: `),
              f.text,
              ' ',
              basisLine(f),
            ]),
          ),
        )
      : empty('Sem achados de diagnóstico nesta análise.'),
    s.integratedView ? pairOf('Visão integrada', s.integratedView) : null,
  );
}

function businessPart(b) {
  const byRole = new Map();
  for (const c of b.channels) byRole.set(c.role, [...(byRole.get(c.role) || []), c]);
  return part(
    'Modelo de negócio e capacidade',
    b.models.length ? labelsOf(b.models, BUSINESS_MODEL_LABELS) : null,
    based(b.summary),
    h(
      'div',
      { class: 'pairs' },
      pairOf('Modelo', labelsOf(b.models, BUSINESS_MODEL_LABELS)),
      pairOf('O que vende', labelsOf(b.offerings, OFFERING_KIND_LABELS)),
      pairOf('Como recebe', labelsOf(b.revenueModels, REVENUE_MODEL_LABELS)),
      pairOf('Operação', labelsOf(b.operations, OPERATION_TYPE_LABELS)),
      b.pricePositioning !== 'unknown'
        ? pairOf('Preço', PRICE_POSITIONING_LABELS[b.pricePositioning])
        : null,
      [...byRole].map(([role, items]) =>
        listOf(`Canais de ${CHANNEL_ROLE_LABELS[role].toLowerCase()}`, items, (c) => [
          CHANNEL_KIND_LABELS[c.kind],
          c.detail ? `: ${c.detail}` : '',
          ' ',
          basisLine(c),
        ]),
      ),
      listOf('Intermediários', b.intermediaries, (x) => [x.text, ' ', basisLine(x)]),
      listOf('Segmentos atendidos', b.segments, (x) => [x.text, ' ', basisLine(x)]),
      listOf('Capacidade comercial', b.capacity, (x) => [x.text, ' ', basisLine(x)]),
      listOf('Maturidade', b.maturity, (m) => [
        h('strong', {}, `${MATURITY_AREA_LABELS[m.area]} (${LEVELS[m.level].toLowerCase()}): `),
        m.note,
        ' ',
        basisLine(m),
      ]),
    ),
    b.mismatch ? pairOf('Descompasso', based(b.mismatch)) : null,
  );
}

function competitorLine(c) {
  return [
    h('strong', {}, c.name),
    ` · ${COMPETITOR_CATEGORY_LABELS[c.category]}`,
    c.location ? ` · ${c.location}` : '',
    h('div', { class: 'small' }, c.why),
    c.overlap.length
      ? h('div', { class: 'small muted' }, `Disputa: ${labelsOf(c.overlap, OVERLAP_AXIS_LABELS)}`)
      : null,
    c.differentiator ? h('div', { class: 'small' }, `Diferencial: ${c.differentiator}`) : null,
    h('div', { class: 'source' }, c.website ? link(c.website) : null, basisLine(c)),
  ];
}

function geographyPart(s) {
  const g = s.geography;
  const current = s.competitors.filter((c) => c.scenario === 'current');
  const expansion = s.competitors.filter((c) => c.scenario === 'expansion');
  const r = g.deliveryRadius;
  return part(
    'Geografia e concorrência',
    `${MARKET_REACH_LABELS[g.reach]} · ${SALES_PRESENCE_LABELS[g.presence].toLowerCase()}`,
    h(
      'div',
      { class: 'pairs' },
      pairOf('Alcance', MARKET_REACH_LABELS[g.reach]),
      pairOf('Presença de venda', SALES_PRESENCE_LABELS[g.presence]),
      r
        ? pairOf(
            'Raio de entrega',
            `${r.km} km (${RADIUS_KIND_LABELS[r.kind].toLowerCase()}) `,
            basisLine(r),
          )
        : null,
      pairOf('Por quê', g.reason),
    ),
    // As dez dimensões sempre aparecem: a que a análise não trouxe fica como "não se sabe".
    listOf(
      'As dez dimensões',
      GeoDimensionKey.options.map(
        (key) => g.dimensions.find((d) => d.key === key) || { key, value: null },
      ),
      (d) => [
        h('strong', {}, `${GEO_DIMENSION_LABELS[d.key]}: `),
        d.value || 'não se sabe',
        ' ',
        d.value ? basisLine(d) : null,
      ],
    ),
    listOf('Concorrentes no cenário atual', current, competitorLine),
    listOf('Concorrentes num cenário de expansão', expansion, competitorLine),
    !s.competitors.length
      ? empty('Nenhum concorrente com sobreposição real foi identificado.')
      : null,
    listOf('Descartados', s.discardedCompetitors, (d) => `${d.name}: ${d.reason}`),
  );
}

function marketPart(s) {
  return part(
    'Mercado',
    s.market.length ? 'dados do setor, não da empresa' : null,
    s.market.length
      ? h(
          'ul',
          { class: 'bullets' },
          s.market.map((m) =>
            h(
              'li',
              {},
              m.text,
              h(
                'div',
                { class: 'source' },
                h('span', {}, MARKET_SCOPE_LABELS[m.scope]),
                m.date ? h('span', {}, m.date.length === 4 ? m.date : formatDate(m.date)) : null,
                basisLine(m),
              ),
            ),
          ),
        )
      : empty('Sem dados de mercado com fonte nesta análise.'),
  );
}

function approachPart(a) {
  return part(
    'Estratégia de abordagem',
    `${APPROACH_DEPTH_LABELS[a.depth].toLowerCase()} · ${APPROACH_STYLE_LABELS[a.style].toLowerCase()}`,
    h(
      'div',
      { class: 'pairs' },
      pairOf(
        'Com quem falar',
        `${INTERLOCUTOR_FUNCTION_LABELS[a.interlocutor]}. ${a.interlocutorReason}`,
      ),
      pairOf('Estilo', `${APPROACH_STYLE_LABELS[a.style]}. ${a.styleReason}`),
      pairOf('Tipo de abordagem', `${APPROACH_DEPTH_LABELS[a.depth]}. ${a.depthReason}`),
      pairOf(
        'Objetivo do contato',
        `${CONTACT_OBJECTIVE_LABELS[a.objective]} · mensagem ${DENSITY[a.density]}`,
      ),
      pairOf('Canal', a.channel),
      pairOf('Argumento', a.argument),
      listOf('Mostrar no primeiro contato', a.share),
      listOf('Guardar para depois', a.reserve),
      pairOf('Próximo passo', a.nextStep),
      listOf('Retomar quando', a.followUpWhen),
      listOf('Parar quando', a.stopWhen),
    ),
  );
}

function checksPart(s) {
  if (!s.toConfirm.length && !s.warnings.length && !s.lenses.length) return null;
  return part(
    'A confirmar e como a análise foi feita',
    `${s.toConfirm.length} a confirmar · ${s.warnings.length} ajuste(s)`,
    listOf('Confirmar antes de agir', s.toConfirm),
    listOf('O que as regras do app ajustaram', s.warnings, (w) => w.message),
    listOf('Pontos de vista usados na análise', s.lenses, (l) =>
      l.why ? `${SPECIALIST_LENS_LABELS[l.lens]}: ${l.why}` : SPECIALIST_LENS_LABELS[l.lens],
    ),
  );
}

/** Partes do dossiê estratégico, na ordem de leitura (todas fechadas por padrão). */
/**
 * @param s dossiê estratégico conferido
 * @param review campo review da análise (revisão adversarial), se houver
 * @param ui {onStart, running, disabled} para o botão da revisão
 */
export function strategicParts(s, review = null, ui = {}) {
  return [
    qualificationPart(s.qualification),
    hypothesesPart(s, review, ui),
    diagnosisPart(s),
    businessPart(s.business),
    geographyPart(s),
    marketPart(s),
    approachPart(s.approach),
    checksPart(s),
  ].filter(Boolean);
}
