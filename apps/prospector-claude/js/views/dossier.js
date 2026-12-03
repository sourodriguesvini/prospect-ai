// O dossiê de uma empresa: veredito, tese, avaliação, acontecimentos, pessoas, evidências e o
// rastro da pesquisa. Só desenha; o estado (aba de evidências) vem de quem chama.
import {
  CHECK_LABELS,
  DIM_LABELS,
  EVENT_LABELS,
  KIND_LABELS,
  LEVEL_BARS,
  LEVELS,
  PROFILES,
  SOLUTIONS,
  VERDICTS,
} from '../lib/catalog.js';
import { formatDate, formatDuration, formatWhen, h, hostOf, link } from '../lib/dom.js';
import { PROMPT_VERSION } from '../prompts/analise-v1.js';

export function block(title, aside, ...kids) {
  return h(
    'section',
    { class: 'block' },
    h('header', {}, h('h2', {}, title), aside ? h('span', { class: 'muted small' }, aside) : null),
    ...kids,
  );
}

export function pair(label, value) {
  if (!value) return null;
  return h('div', { class: 'pair' }, h('span', { class: 'k' }, label), h('span', {}, value));
}

const bulletPair = (label, items) =>
  items.length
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

export const checkBadge = (check) =>
  h('span', { class: `check ${check}` }, CHECK_LABELS[check] || '');

export function statusBox(a, live = false) {
  if (a.status === 'running' && live) return null;
  const text =
    a.status === 'running'
      ? 'Esta investigação foi interrompida (o app foi fechado antes de terminar).'
      : a.error || 'A investigação não terminou.';
  return h(
    'div',
    { class: `box ${a.status === 'canceled' ? '' : 'warn'}` },
    h('p', {}, text),
    h('p', { class: 'small muted' }, formatWhen(a.createdAt)),
  );
}

/** @param {{ evidenceTab: string, onTab: (key: string) => void }} ui */
export function analysisView(a, ui) {
  if (a.status !== 'done' || !a.result) return [statusBox(a)];
  const r = a.result;
  const t = r.thesis;
  const verdict = VERDICTS[t.verdict] || VERDICTS.falta_informacao;
  const solution = SOLUTIONS[t.solutionId];
  const out = [];

  out.push(
    h(
      'section',
      { class: `verdict ${verdict.tone}` },
      h('span', { class: `pill ${verdict.tone}` }, verdict.label),
      h('p', { class: 'headline' }, t.headline || 'Sem resumo.'),
      h(
        'p',
        { class: 'meta' },
        [
          `Em nome de ${PROFILES[t.profileId] || t.profileId}`,
          solution ? `Solução: ${solution.name}` : 'Sem solução do catálogo',
          `análise de ${formatWhen(a.createdAt)}`,
        ].join(' · '),
      ),
      r.changes ? h('p', { class: 'small' }, h('strong', {}, 'O que mudou: '), r.changes) : null,
    ),
  );

  if (r.warnings?.length) {
    out.push(
      h(
        'div',
        { class: 'box warn' },
        h('strong', {}, 'Antes de usar esta tese'),
        h(
          'ul',
          {},
          r.warnings.map((w) => h('li', {}, w)),
        ),
      ),
    );
  }

  out.push(
    block(
      'Tese',
      null,
      h(
        'div',
        { class: 'pairs' },
        pair('Ângulo principal', t.mainAngle.title),
        pair('Por que agora', t.whyNow),
        pair('Contexto', t.mainAngle.context),
        pair('Problema provável (hipótese)', t.mainAngle.problem),
        pair('Com quem falar', t.whoToTalk),
        pair('Assunto para abrir a conversa', t.openingTopic),
      ),
      t.alternatives.length
        ? h(
            'div',
            { class: 'pair' },
            h('span', { class: 'k' }, 'Alternativas'),
            h(
              'ul',
              { class: 'bullets' },
              t.alternatives.map((alt) =>
                h(
                  'li',
                  {},
                  h('strong', {}, alt.title),
                  SOLUTIONS[alt.solutionId] ? ` (${SOLUTIONS[alt.solutionId].name})` : '',
                  alt.why ? `: ${alt.why}` : '',
                ),
              ),
            ),
          )
        : null,
      h(
        'div',
        { class: 'pairs' },
        bulletPair('Não oferecer', t.doNotOffer),
        bulletPair('Confirmar antes de abordar', t.toConfirm),
      ),
    ),
  );

  out.push(
    block(
      'Avaliação',
      'níveis qualitativos, sem nota de falsa precisão',
      h(
        'div',
        { class: 'dims' },
        Object.entries(DIM_LABELS).map(([key, label]) => {
          const d = t.dimensions[key] || { level: 'unknown', reason: '' };
          const bars = LEVEL_BARS[d.level] || 0;
          return h(
            'div',
            { class: 'dim' },
            h('span', { class: 'k muted small' }, label),
            h(
              'span',
              { class: 'meter', 'aria-hidden': 'true' },
              [1, 2, 3].map((n) => h('i', { class: n <= bars ? 'on' : '' })),
            ),
            h('span', { class: 'lvl' }, LEVELS[d.level]),
            d.reason ? h('span', { class: 'small' }, d.reason) : null,
          );
        }),
      ),
    ),
  );

  const events = [...r.events].sort((x, y) => (y.date || '').localeCompare(x.date || ''));
  out.push(
    block(
      'Acontecimentos',
      events.length ? `${events.length} encontrado(s)` : null,
      events.length
        ? h(
            'div',
            { class: 'timeline' },
            events.map((e) =>
              h(
                'article',
                { class: 'event' },
                h(
                  'div',
                  { class: 'when' },
                  h('span', { class: 'date' }, formatDate(e.date)),
                  h('span', { class: 'tag' }, EVENT_LABELS[e.type] || 'acontecimento'),
                ),
                h(
                  'div',
                  { class: 'body' },
                  h('h3', {}, e.title),
                  e.summary ? h('p', {}, e.summary) : null,
                  e.quote ? h('blockquote', {}, e.quote) : null,
                  e.consequence
                    ? h(
                        'p',
                        { class: 'small' },
                        h('strong', {}, 'O que muda (inferência): '),
                        e.consequence,
                      )
                    : null,
                  e.dateNote
                    ? h('p', { class: 'small', style: 'color: var(--warning)' }, e.dateNote)
                    : null,
                  h(
                    'div',
                    { class: 'source' },
                    e.sourceUrl
                      ? link(e.sourceUrl, e.publisher || hostOf(e.sourceUrl) || 'fonte')
                      : h('span', {}, 'sem fonte'),
                    checkBadge(e.check),
                  ),
                ),
              ),
            ),
          )
        : h(
            'p',
            { class: 'muted' },
            'Nenhum acontecimento com fonte encontrado nesta investigação.',
          ),
    ),
  );

  if (r.people.length) {
    out.push(
      block(
        'Quem decide',
        'nome e cargo públicos',
        h(
          'ul',
          { class: 'evidence' },
          r.people.map((p) =>
            h(
              'li',
              { class: 'claim' },
              h('strong', {}, p.name || 'Nome não informado'),
              p.role ? h('span', {}, p.role) : null,
              h(
                'div',
                { class: 'source' },
                p.sourceUrl ? link(p.sourceUrl, hostOf(p.sourceUrl)) : null,
                checkBadge(p.check),
              ),
            ),
          ),
        ),
      ),
    );
  }

  out.push(evidenceBlock(r, ui));

  if (r.gaps.length)
    out.push(
      block(
        'O que não deu para confirmar',
        null,
        h(
          'ul',
          { class: 'bullets' },
          r.gaps.map((g) => h('li', {}, g)),
        ),
      ),
    );

  const c = r.company;
  out.push(
    block(
      'A empresa',
      null,
      h(
        'div',
        { class: 'pairs' },
        pair('O que faz', c.summary),
        pair('Setor', c.sector),
        pair('Público', c.audience),
        pair('Produtos e serviços', c.offerings.join(' · ')),
        pair(
          'Site confirmado',
          c.website ? link(c.website, c.website.replace(/^https?:\/\//, '')) : '',
        ),
        pair('Como a identidade foi confirmada', c.identityCheck),
      ),
    ),
  );

  out.push(trailBlock(a));
  return out;
}

const confidenceLevel = (c) => (c >= 0.75 ? 'alta' : c >= 0.5 ? 'média' : 'baixa');

function evidenceBlock(r, ui) {
  const counts = { all: r.evidence.length, fact: 0, inference: 0, hypothesis: 0 };
  for (const e of r.evidence) counts[e.shownKind] += 1;
  const tab = ui.evidenceTab || 'all';
  const items = r.evidence.filter((e) => tab === 'all' || e.shownKind === tab);
  const tabs = h(
    'div',
    { class: 'tabs', role: 'group', 'aria-label': 'Filtrar evidências' },
    [
      ['all', 'Todas'],
      ['fact', 'Fatos'],
      ['inference', 'Inferências'],
      ['hypothesis', 'Hipóteses'],
    ].map(([key, label]) =>
      h(
        'button',
        {
          class: 'btn ghost small',
          type: 'button',
          'aria-pressed': tab === key ? 'true' : 'false',
          onclick: () => ui.onTab(key),
        },
        `${label} (${counts[key]})`,
      ),
    ),
  );
  return block(
    'Evidências',
    'confiança calculada pelo app, não pelo modelo',
    tabs,
    items.length
      ? h(
          'ul',
          { class: 'evidence' },
          items.map((e) =>
            h(
              'li',
              { class: 'claim' },
              h(
                'div',
                { class: 'top-line' },
                h('span', { class: 'kind' }, KIND_LABELS[e.shownKind]),
                h('span', {}, `confiança ${confidenceLevel(e.confidence)}`),
                h('span', {}, e.topic),
                e.unconfirmedFact ? h('span', {}, 'citada como fato, sem a página aberta') : null,
              ),
              h('p', {}, e.statement),
              e.quote ? h('blockquote', {}, e.quote) : null,
              e.reasoning ? h('p', { class: 'small muted' }, e.reasoning) : null,
              e.sourceUrl
                ? h(
                    'div',
                    { class: 'source' },
                    link(e.sourceUrl, hostOf(e.sourceUrl) || e.sourceUrl),
                    checkBadge(e.check),
                  )
                : null,
            ),
          ),
        )
      : h('p', { class: 'muted' }, 'Nada nesta categoria.'),
  );
}

function trailBlock(a) {
  const u = a.usage || {};
  const trail = a.trail || { searches: [], pages: [] };
  const bits = [
    formatDuration(u.durationMs),
    `${u.searches ?? trail.searches.length} busca(s)`,
    `${u.pagesOpened ?? 0} página(s) lida(s)`,
    u.pagesFailed ? `${u.pagesFailed} não abriu(ram)` : '',
    a.model ? `modelo ${a.model}` : '',
    typeof u.costUsd === 'number'
      ? `equivalente a US$ ${u.costUsd.toFixed(2)} na API (pago pela assinatura)`
      : '',
  ].filter(Boolean);
  return h(
    'details',
    {},
    h('summary', {}, 'Como esta investigação foi feita'),
    h(
      'div',
      { class: 'evidence' },
      h('p', { class: 'small muted num' }, bits.join(' · ')),
      trail.searches.length
        ? h(
            'div',
            { class: 'pair' },
            h('span', { class: 'k' }, 'Buscas'),
            h(
              'ul',
              { class: 'bullets small' },
              trail.searches.map((q) => h('li', {}, q)),
            ),
          )
        : null,
      trail.pages.length
        ? h(
            'div',
            { class: 'pair' },
            h('span', { class: 'k' }, 'Páginas'),
            h(
              'ul',
              { class: 'bullets small' },
              trail.pages.map((p) =>
                h('li', {}, link(p.url), p.ok === false ? ' (não abriu)' : ''),
              ),
            ),
          )
        : null,
      h(
        'p',
        { class: 'small muted' },
        `Prompt ${a.promptVersion || PROMPT_VERSION}. O Claude Code só tinha pesquisa e leitura de páginas; nada foi enviado a ninguém.`,
      ),
    ),
  );
}
