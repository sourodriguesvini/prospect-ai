// Hoje: o que pede atenção agora. Mesmas seções do Prospector (conversas, aprovações, oportunidades
// e pesquisas do Descobrir, empresas analisadas, empresas para rever); as que dependem de fatias
// futuras dizem isso.
import { VERDICTS } from '../lib/catalog.js';
import { formatDuration, formatWhen, greeting, h, icon } from '../lib/dom.js';
import { engine } from '../lib/engine.js';
import { bus, store } from '../lib/store.js';
import { hrefFor } from '../nav.js';
import { opportunities } from '../services/discovery.js';
import { watchList } from '../services/monitoring.js';
import { approvalQueue, opportunityById, overview } from '../services/relationship.js';
import { ATTENTION_LABELS, MESSAGE_KIND_LABELS, PRIORITY_BAND_LABELS } from '../vendor/dominio.js';
import { engineSummary } from '../ui/engine-ui.js';

function initials(name) {
  return (
    String(name || '?')
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0].toUpperCase())
      .join('') || '?'
  );
}

function companyRow(c, sub) {
  const verdict = VERDICTS[c.lastVerdict];
  return h(
    'a',
    { class: 'row-item', href: hrefFor('empresa', c.id) },
    h('span', { class: 'avatar', 'aria-hidden': 'true' }, initials(c.name)),
    h(
      'span',
      { class: 'main' },
      h('span', { class: 'title' }, c.name),
      h('span', { class: 'sub' }, sub),
    ),
    verdict
      ? h(
          'span',
          { class: `badge ${verdict.tone === 'neutral' ? '' : verdict.tone}` },
          verdict.short,
        )
      : h('span', { class: 'badge' }, 'sem análise'),
  );
}

function card(title, count, body, more) {
  return h(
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
}

const emptyState = (title, text, action) =>
  h('div', { class: 'empty-state' }, h('strong', {}, title), h('span', {}, text), action || null);

export function mount(root) {
  const render = () => {
    const companies = store.companies;
    const analyzed = companies
      .filter((c) => c.lastAnalysisAt)
      .sort((a, b) => String(b.lastAnalysisAt).localeCompare(String(a.lastAnalysisAt)));
    const toApproach = companies.filter((c) => c.lastVerdict === 'vale_abordar');
    // Mesma lista do Monitoramento: prazo de olhar de novo vencido, pelo último veredito.
    const toReview = store.rel.ready
      ? watchList()
          .items.filter((i) => i.state === 'due')
          .map((i) => ({ item: i, company: companies.find((c) => c.id === i.companyId) }))
          .filter((x) => x.company)
      : [];
    const neverAnalyzed = companies.filter((c) => !c.lastAnalysisAt);
    const opps = opportunities();
    const rel = store.rel.ready ? overview() : null;
    const queue = store.rel.ready ? approvalQueue() : null;
    const runs = store.runs.slice(0, 5);
    const eng = engineSummary();
    const today = new Date().toLocaleDateString('pt-BR', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
    });

    const kids = [
      h(
        'header',
        { class: 'page-head' },
        h(
          'div',
          {},
          h('h1', {}, `${greeting()}.`),
          h('p', {}, `Hoje é ${today}. Aqui fica o que pede a sua atenção.`),
        ),
      ),
      h(
        'div',
        { class: 'tiles' },
        h(
          'a',
          { class: 'tile accent', href: '#empresas' },
          h('span', { class: 'lbl' }, 'Vale abordar'),
          h('span', { class: 'big' }, String(toApproach.length)),
          h('span', { class: 'sub' }, 'empresas com tese pronta'),
        ),
        h(
          'a',
          { class: 'tile', href: '#empresas' },
          h('span', { class: 'lbl muted' }, 'Empresas'),
          h('span', { class: 'big' }, String(companies.length)),
          h('span', { class: 'sub muted' }, `${neverAnalyzed.length} sem investigação`),
        ),
        h(
          'a',
          { class: 'tile dusk', href: '#monitoramento' },
          h('span', { class: 'lbl' }, 'Para rever'),
          h('span', { class: 'big' }, String(toReview.length)),
          h('span', { class: 'sub' }, 'prazo de olhar de novo vencido'),
        ),
        h(
          'a',
          { class: 'tile dark', href: '#motor' },
          h('span', { class: 'lbl' }, 'Motor'),
          h(
            'span',
            { style: 'display:flex; gap:8px; align-items:center; font-weight:600' },
            h('span', { class: `dot ${eng.tone}` }),
            eng.text,
          ),
          h(
            'span',
            { class: 'sub' },
            engine.run
              ? `há ${formatDuration(Date.now() - engine.run.startedAt) || '0 s'}`
              : 'Claude Code deste computador',
          ),
        ),
      ),
    ];

    if (engine.run) {
      const run = engine.run;
      kids.push(
        card(
          'Em andamento',
          null,
          h(
            'div',
            { class: 'row-item' },
            h('span', { class: 'spinner', 'aria-hidden': 'true' }),
            h(
              'span',
              { class: 'main' },
              h('span', { class: 'title' }, `Claude Code ${run.label}`),
              h(
                'span',
                { class: 'sub num' },
                `${run.searches.length} busca(s) · ${run.pages.filter((p) => p.ok).length} página(s) lida(s)`,
              ),
            ),
            run.context?.companyId || run.context?.runId
              ? h(
                  'a',
                  {
                    class: 'btn ghost small',
                    href: run.context.runId
                      ? hrefFor('pesquisa', run.context.runId)
                      : hrefFor('empresa', run.context.companyId),
                  },
                  'Acompanhar',
                )
              : null,
          ),
        ),
      );
    }

    kids.push(
      h(
        'div',
        { class: 'grid-2' },
        card(
          'Conversas',
          rel ? rel.items.length : null,
          rel?.items.length
            ? h(
                'div',
                { class: 'rows' },
                rel.items
                  .slice(0, 5)
                  .map((it) =>
                    h(
                      'a',
                      { class: 'row-item', href: hrefFor('oportunidade', it.opportunityId) },
                      h(
                        'span',
                        { class: 'main' },
                        h('span', { class: 'title' }, it.companyName),
                        h('span', { class: 'sub' }, it.detail),
                      ),
                      h('span', { class: 'badge' }, ATTENTION_LABELS[it.kind] || it.kind),
                    ),
                  ),
              )
            : emptyState(
                rel ? 'Nada pedindo atenção nas conversas' : 'Carregando as conversas…',
                'Respostas a dar, follow-ups vencidos ou para hoje e conversas paradas aparecem aqui.',
              ),
          h('a', { class: 'linkish small', href: '#conversas-andamento' }, 'Abrir Conversas'),
        ),
        card(
          'Aprovações',
          queue ? queue.toReview.length : null,
          queue?.toReview.length
            ? h(
                'div',
                { class: 'rows' },
                queue.toReview
                  .slice(0, 5)
                  .map((m) =>
                    h(
                      'a',
                      { class: 'row-item', href: hrefFor('oportunidade', m.opportunityId) },
                      h(
                        'span',
                        { class: 'main' },
                        h(
                          'span',
                          { class: 'title' },
                          opportunityById(m.opportunityId)?.companyName || 'Empresa',
                        ),
                        h(
                          'span',
                          { class: 'sub' },
                          `${MESSAGE_KIND_LABELS[m.kind] || m.kind} · v${m.version}`,
                        ),
                      ),
                      h('span', { class: 'badge warning' }, 'Rascunho'),
                    ),
                  ),
              )
            : emptyState(
                'Nada esperando você',
                'Toda mensagem passa por aqui antes de você usá-la, com o conteúdo travado pelo hash. Nada sai sem a sua aprovação.',
              ),
          h('a', { class: 'linkish small', href: '#aprovacoes' }, 'Abrir'),
        ),
      ),
      h(
        'div',
        { class: 'grid-2' },
        card(
          'Oportunidades do Descobrir',
          opps.length,
          opps.length
            ? h(
                'div',
                { class: 'rows' },
                opps
                  .slice(0, 5)
                  .map((p) =>
                    h(
                      'a',
                      { class: 'row-item', href: hrefFor('encontrada', p.id) },
                      h(
                        'span',
                        { class: 'avatar', 'aria-hidden': 'true' },
                        initials(p.displayName),
                      ),
                      h(
                        'span',
                        { class: 'main' },
                        h('span', { class: 'title' }, p.displayName),
                        h(
                          'span',
                          { class: 'sub' },
                          [p.segment, [p.city, p.uf].filter(Boolean).join('/')]
                            .filter(Boolean)
                            .join(' · ') || 'encontrada no Descobrir',
                        ),
                      ),
                      h(
                        'span',
                        { class: `badge ${p.priority === 'high' ? 'success' : 'accent'}` },
                        PRIORITY_BAND_LABELS[p.priority],
                      ),
                    ),
                  ),
              )
            : emptyState(
                'Nenhuma oportunidade ainda',
                'Empresas com prioridade alta ou média encontradas no Descobrir aparecem aqui.',
                h(
                  'a',
                  { class: 'btn small', href: '#descobrir' },
                  icon('search', 14),
                  'Nova pesquisa',
                ),
              ),
          opps.length
            ? h('a', { class: 'linkish small', href: '#descobrir-empresas' }, 'Ver todas')
            : null,
        ),
        card(
          'Pesquisas recentes',
          null,
          runs.length
            ? h(
                'div',
                { class: 'rows' },
                runs.map((r) =>
                  h(
                    'a',
                    { class: 'row-item', href: hrefFor('pesquisa', r.id) },
                    h(
                      'span',
                      { class: 'main' },
                      h('span', { class: 'title' }, r.request.slice(0, 90)),
                      h(
                        'span',
                        { class: 'sub' },
                        r.status === 'completed'
                          ? `${r.progress?.prospects || 0} empresa(s) · ${formatWhen(r.createdAt)}`
                          : formatWhen(r.createdAt),
                      ),
                    ),
                    h(
                      'span',
                      {
                        class: `badge ${{ running: 'accent', completed: 'success', failed: 'danger' }[r.status] || ''}`,
                      },
                      {
                        running: 'Pesquisando',
                        completed: 'Concluída',
                        failed: 'Falhou',
                        cancelled: 'Cancelada',
                      }[r.status] || r.status,
                    ),
                  ),
                ),
              )
            : emptyState(
                'Nenhuma pesquisa ainda',
                'Use o Descobrir para encontrar empresas novas.',
              ),
        ),
      ),
      h(
        'div',
        { class: 'grid-2' },
        card(
          'Empresas analisadas',
          analyzed.length,
          analyzed.length
            ? h(
                'div',
                { class: 'rows' },
                analyzed
                  .slice(0, 6)
                  .map((c) =>
                    companyRow(
                      c,
                      `${c.lastHeadline || 'dossiê pronto'} · ${formatWhen(c.lastAnalysisAt)}`,
                    ),
                  ),
              )
            : emptyState(
                'Nenhuma empresa investigada ainda',
                'Cadastre uma empresa e peça ao Claude para investigar.',
                h('a', { class: 'btn small', href: '#empresas' }, icon('plus', 14), 'Nova empresa'),
              ),
          analyzed.length > 6
            ? h('a', { class: 'linkish small', href: '#empresas' }, 'Ver todas')
            : null,
        ),
        card(
          'Empresas para rever',
          toReview.length,
          toReview.length
            ? h(
                'div',
                { class: 'rows' },
                toReview
                  .slice(0, 6)
                  .map(({ item, company }) =>
                    companyRow(
                      company,
                      `${item.days === 0 ? 'vence hoje' : `vencida há ${item.days} ${item.days === 1 ? 'dia' : 'dias'}`} · última análise ${formatWhen(item.lastInvestigatedAt)}`,
                    ),
                  ),
              )
            : emptyState(
                'Tudo em dia',
                'Empresas aparecem aqui quando passa o prazo de olhar de novo: 7 dias para "Vale abordar", 30 para o resto.',
              ),
          h('a', { class: 'linkish small', href: '#monitoramento' }, 'Ver o Monitoramento'),
        ),
      ),
    );

    if (neverAnalyzed.length) {
      kids.push(
        card(
          'Ainda sem investigação',
          neverAnalyzed.length,
          h(
            'div',
            { class: 'rows' },
            neverAnalyzed
              .slice(0, 6)
              .map((c) =>
                companyRow(
                  c,
                  [c.city, 'cadastrada', formatWhen(c.createdAt)].filter(Boolean).join(' · '),
                ),
              ),
          ),
        ),
      );
    }

    if (store.state === 'missing')
      kids.splice(
        1,
        0,
        h(
          'div',
          { class: 'box warn' },
          'O armazenamento no claude.ai não está disponível aqui. Entre na sua conta do Claude.',
        ),
      );
    else if (store.state === 'error')
      kids.splice(1, 0, h('div', { class: 'box bad' }, store.error));
    else if (store.state === 'loading' || store.state === 'slow')
      kids.splice(
        1,
        0,
        h(
          'p',
          { class: 'muted small', role: 'status' },
          store.state === 'slow' ? 'O armazenamento está demorando a responder.' : 'Carregando…',
        ),
      );

    root.replaceChildren(...kids.filter(Boolean));
  };

  let last = 0;
  const offs = [
    bus.on('companies', render),
    bus.on('discovery', render),
    bus.on('relationship', render),
    bus.on('engine', render),
    bus.on('run', () => {
      if (Date.now() - last > 3000) {
        last = Date.now();
        render();
      }
    }),
  ];
  render();
  return { destroy: () => offs.forEach((off) => off()) };
}
