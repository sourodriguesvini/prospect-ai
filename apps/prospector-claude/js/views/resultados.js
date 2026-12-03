// Resultados (A6): funil de prospecção do mês ou de todo o período e o consumo do Claude Code no
// mês, como a tela Resultados do Prospector. Só dados reais; a barra é desenho, o número e os
// avisos estão em texto.
import {
  formatDate,
  formatDuration,
  formatWhen,
  h,
  plural,
  replaceKeepingFocus,
} from '../lib/dom.js';
import { bus, store } from '../lib/store.js';
import {
  FUNNEL_MIN_SAMPLE,
  FUNNEL_STAGE_LABELS,
  PERIOD_LABELS,
  approachLearning,
  funnel,
  monthStart,
  monthUsage,
  watchUsage,
} from '../services/results.js';
import { badge, card, emptyState, loading, pageHead } from '../ui/parts.js';

/** O que cada etapa conta, com os nomes deste app. */
const STAGE_HINTS = {
  found: 'Vistas pela primeira vez numa pesquisa do Descobrir.',
  saved: 'Cadastradas em Empresas, de qualquer origem.',
  investigated: 'Com investigação concluída (conta a data da mais recente).',
  approached: 'Com abordagem preparada em Conversas.',
  contacted: 'Com envio registrado a partir de mensagem aprovada.',
  replied: 'Com resposta registrada.',
  won: 'Com oportunidade ganha.',
};

const count = (n) => n.toLocaleString('pt-BR');
const pct = (share) =>
  `${(share * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}% da etapa anterior`;
const usd = (v) =>
  `US$ ${v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const hours = (ms) => {
  if (!ms) return '0 min';
  const min = Math.round(ms / 60000);
  if (min < 1) return formatDuration(ms);
  return min < 60
    ? `${min} min`
    : `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')} min`;
};

function funnelList(stages) {
  const max = Math.max(1, ...stages.map((s) => s.count));
  return h(
    'ol',
    { class: 'fbars' },
    stages.map((s) => {
      const width = s.count === 0 ? 0 : Math.max(2, (s.count / max) * 100);
      const share =
        s.shareOfPrevious === null
          ? null
          : s.reliability === 'small'
            ? `${pct(s.shareOfPrevious)} · amostra pequena: menos de ${FUNNEL_MIN_SAMPLE} empresas na etapa anterior`
            : pct(s.shareOfPrevious);
      return h(
        'li',
        { 'data-stage': s.stage },
        h(
          'div',
          { class: 'fbar-head' },
          h(
            'span',
            { class: 'fbar-name' },
            FUNNEL_STAGE_LABELS[s.stage],
            s.demo > 0
              ? h(
                  'span',
                  { class: 'small muted' },
                  badge('DEMO', 'warning'),
                  s.demo === s.count
                    ? ' todas de demonstração'
                    : ` ${count(s.demo)} de demonstração`,
                )
              : null,
          ),
          h('span', { class: 'fbar-count' }, `${count(s.count)}${s.capped ? '+' : ''}`),
        ),
        h(
          'div',
          { class: 'fbar-track', 'aria-hidden': 'true' },
          h('i', { style: `width:${width}%` }),
        ),
        h(
          'p',
          { class: 'small muted' },
          STAGE_HINTS[s.stage],
          share ? h('span', { class: 'fbar-share' }, share) : null,
        ),
      );
    }),
  );
}

function learningTable(rows) {
  return h(
    'div',
    {
      class: 'table-wrap',
      tabindex: '0',
      role: 'region',
      'aria-label': 'Resultado por tipo de abordagem',
    },
    h(
      'table',
      { class: 'usage learning' },
      h(
        'caption',
        { class: 'sr-only' },
        'Oportunidades por tipo de abordagem: preparadas, com contato feito, com resposta e com resposta positiva.',
      ),
      h(
        'thead',
        {},
        h(
          'tr',
          {},
          h('th', { scope: 'col' }, 'Abordagem'),
          h('th', { scope: 'col', class: 'num' }, 'Preparadas'),
          h('th', { scope: 'col', class: 'num' }, 'Com contato feito'),
          h('th', { scope: 'col', class: 'num' }, 'Com resposta'),
          h('th', { scope: 'col', class: 'num' }, 'Resposta positiva'),
        ),
      ),
      h(
        'tbody',
        {},
        rows.map((r) =>
          h(
            'tr',
            {},
            h('th', { scope: 'row' }, r.label),
            h('td', { class: 'num' }, count(r.prepared)),
            h('td', { class: 'num' }, count(r.contacted)),
            h('td', { class: 'num' }, count(r.replied)),
            h('td', { class: 'num' }, count(r.positive)),
          ),
        ),
      ),
    ),
  );
}

function usageTable(usage) {
  const { rows, total } = usage;
  return h(
    'div',
    {
      class: 'table-wrap',
      tabindex: '0',
      role: 'region',
      'aria-label': 'Consumo por tipo de tarefa',
    },
    h(
      'table',
      { class: 'usage' },
      h(
        'caption',
        { class: 'sr-only' },
        'Tarefas do Claude Code no mês, por tipo: quantas, concluídas, tempo e valor equivalente.',
      ),
      h(
        'thead',
        {},
        h(
          'tr',
          {},
          h('th', { scope: 'col' }, 'Tarefa'),
          h('th', { scope: 'col', class: 'num' }, 'Vezes'),
          h('th', { scope: 'col', class: 'num' }, 'Concluídas'),
          h('th', { scope: 'col', class: 'num' }, 'Buscas'),
          h('th', { scope: 'col', class: 'num' }, 'Tempo'),
          h('th', { scope: 'col', class: 'num' }, 'Equivalente na API'),
        ),
      ),
      h(
        'tbody',
        {},
        rows.map((r) =>
          h(
            'tr',
            {},
            h('th', { scope: 'row' }, r.label),
            h('td', { class: 'num' }, count(r.runs)),
            h('td', { class: 'num' }, count(r.done)),
            h('td', { class: 'num' }, count(r.searches)),
            h('td', { class: 'num' }, hours(r.durationMs)),
            h('td', { class: 'num' }, r.withoutCost === r.runs ? 'não informado' : usd(r.costUsd)),
          ),
        ),
      ),
      h(
        'tfoot',
        {},
        h(
          'tr',
          {},
          h('th', { scope: 'row' }, 'Total'),
          h('td', { class: 'num' }, count(total.runs)),
          h('td', { class: 'num' }, count(total.done)),
          h('td', { class: 'num' }, count(total.searches)),
          h('td', { class: 'num' }, hours(total.durationMs)),
          h(
            'td',
            { class: 'num' },
            total.withoutCost === total.runs ? 'não informado' : usd(total.costUsd),
          ),
        ),
      ),
    ),
  );
}

export function mount(root) {
  const s = { period: 'month', usage: null, usageError: '', stop: null };

  const subscribe = () => {
    if (s.stop || !store.db) return;
    s.stop = watchUsage(
      (docs) => {
        s.usage = docs;
        s.usageError = '';
        render();
      },
      (state, message) => {
        if (state !== 'error') return;
        s.usageError = message;
        render();
      },
    );
  };

  const periodTabs = () =>
    h(
      'div',
      { class: 'tabs', role: 'group', 'aria-label': 'Período do funil' },
      Object.entries(PERIOD_LABELS).map(([key, label]) =>
        h(
          'button',
          {
            class: 'btn ghost small',
            type: 'button',
            name: 'periodo',
            'aria-pressed': s.period === key ? 'true' : 'false',
            onclick: () => {
              if (s.period === key) return;
              s.period = key;
              render();
            },
          },
          label,
        ),
      ),
    );

  const funnelCard = () => {
    const since = formatDate(monthStart().toISOString().slice(0, 10));
    const phrase = s.period === 'month' ? `neste mês (desde ${since})` : 'desde o início';
    const notReady = !store.discoveryReady || !store.rel.ready;
    if (store.state !== 'ready' || notReady)
      return card('Funil de prospecção', {}, loading('Lendo empresas, pesquisas e conversas…'));
    const stages = funnel(s.period);
    const empty = stages.every((x) => x.count === 0);
    return card(
      'Funil de prospecção',
      {
        desc: `Empresas distintas que chegaram a cada etapa ${phrase}, contadas pela data da própria etapa. As etapas não acompanham o mesmo grupo: uma empresa investigada agora pode ter sido encontrada antes.`,
        actions: [periodTabs()],
      },
      empty
        ? emptyState(
            `Nenhuma empresa contada ${phrase}.`,
            'O funil começa quando uma pesquisa do Descobrir encontra empresas ou quando você cadastra uma em Empresas.',
            h(
              'div',
              { class: 'actions-row' },
              h('a', { class: 'btn small', href: '#descobrir' }, 'Ir para Descobrir'),
              h('a', { class: 'btn ghost small', href: '#empresas' }, 'Ir para Empresas'),
            ),
          )
        : h(
            'div',
            { style: 'display:grid; gap:14px' },
            funnelList(stages),
            h(
              'p',
              { class: 'small muted' },
              `A porcentagem compara com a etapa anterior e só aparece quando as duas foram lidas por inteiro e a razão não passa de 100%. Com menos de ${FUNNEL_MIN_SAMPLE} empresas na etapa anterior, ela vem marcada como amostra pequena. Número com "+" chegou ao limite de leitura e pode ser maior.`,
            ),
          ),
    );
  };

  const learningCard = () => {
    const desc =
      'Oportunidades reais (sem DEMO) pelo tipo de abordagem da estratégia em vigor. Resposta positiva: interesse, pedido de informação, pergunta, pedido de proposta ou de reunião, pela leitura da resposta.';
    if (store.state !== 'ready' || !store.rel.ready)
      return card('Aprendizado das abordagens', { desc }, loading('Lendo as conversas…'));
    const { rows, losses, comparison } = approachLearning();
    if (!rows.length && !losses.length)
      return card(
        'Aprendizado das abordagens',
        { desc },
        emptyState(
          'Nenhuma abordagem preparada ainda.',
          'Quando houver contatos feitos e respostas registradas, a comparação entre os tipos de abordagem aparece aqui.',
        ),
      );
    return card(
      'Aprendizado das abordagens',
      { desc },
      rows.length ? learningTable(rows) : null,
      comparison ? h('p', {}, comparison.message) : null,
      h(
        'p',
        { class: 'small muted' },
        'Leitura observacional: as abordagens não foram sorteadas, então a diferença pode vir do tipo de empresa e não da abordagem. Nada muda sozinho nos prompts ou nas regras.',
      ),
      losses.length
        ? h(
            'div',
            { class: 'stack-tight' },
            h('h3', {}, 'Perdas pelo motivo'),
            h(
              'ul',
              { class: 'bullets small' },
              losses.map((g) =>
                h(
                  'li',
                  {},
                  h('strong', {}, `${g.label}: ${count(g.count)}`),
                  ` (${g.reasons.map(([label, n]) => `${label.toLowerCase()} ${n}`).join(', ')})`,
                ),
              ),
            ),
            h(
              'p',
              { class: 'small muted' },
              'Sem resposta não é recusa: só "Recusa informada pela empresa" conta como recusa.',
            ),
          )
        : null,
    );
  };

  const usageCard = () => {
    const since = formatDate(monthStart().toISOString().slice(0, 10));
    const desc = `Desde ${since}, no horário deste computador. O Claude Code roda pela sua assinatura: o valor em dólar é o equivalente que ele informa na API, não uma cobrança.`;
    if (!store.db) return card('Consumo do mês', { desc }, emptyState('Sem armazenamento.'));
    if (s.usageError)
      return card(
        'Consumo do mês',
        { desc },
        h('div', { class: 'box bad', role: 'alert' }, s.usageError),
      );
    if (!s.usage) return card('Consumo do mês', { desc }, loading('Lendo o consumo…'));
    const usage = monthUsage(s.usage);
    if (!usage.total.runs)
      return card(
        'Consumo do mês',
        { desc },
        emptyState(
          'Nenhuma tarefa do Claude Code neste mês.',
          'Cada investigação, pesquisa, pergunta ao Copiloto ou texto preparado entra aqui quando termina. A contagem começou com esta versão do app.',
        ),
      );
    const { total } = usage;
    return card(
      'Consumo do mês',
      { desc },
      h(
        'div',
        { class: 'tiles usage-tiles' },
        h(
          'div',
          { class: 'tile' },
          h('span', { class: 'lbl muted' }, 'Tarefas'),
          h('span', { class: 'big' }, count(total.runs)),
          h('span', { class: 'sub muted' }, `${count(total.done)} concluídas`),
        ),
        h(
          'div',
          { class: 'tile' },
          h('span', { class: 'lbl muted' }, 'Tempo do Claude Code'),
          h('span', { class: 'big' }, hours(total.durationMs)),
          h('span', { class: 'sub muted' }, plural(total.searches, 'busca', 'buscas') + ' na web'),
        ),
        h(
          'div',
          { class: 'tile' },
          h('span', { class: 'lbl muted' }, 'Equivalente na API'),
          h('span', { class: 'big' }, total.withoutCost === total.runs ? '—' : usd(total.costUsd)),
          h(
            'span',
            { class: 'sub muted' },
            total.withoutCost
              ? `${plural(total.withoutCost, 'tarefa', 'tarefas')} sem valor informado`
              : 'pago pela assinatura',
          ),
        ),
      ),
      usageTable(usage),
      usage.capped
        ? h(
            'p',
            { class: 'small muted' },
            'A leitura parou nas 1.000 tarefas mais recentes: o total do mês pode ser maior.',
          )
        : null,
    );
  };

  const render = () => {
    if (!root.isConnected) return;
    subscribe();
    replaceKeepingFocus(
      root,
      pageHead({
        title: 'Resultados',
        sub: 'Números do seu próprio uso: quantas empresas passaram por cada etapa e quanto o Claude Code trabalhou no mês.',
      }),
      funnelCard(),
      learningCard(),
      usageCard(),
      h('p', { class: 'small muted' }, `Lido em ${formatWhen(new Date().toISOString())}.`),
    );
  };

  render();
  const offs = [
    bus.on('companies', render),
    bus.on('discovery', render),
    bus.on('relationship', render),
  ];
  return {
    destroy: () => {
      offs.forEach((off) => off());
      s.stop?.();
    },
  };
}
