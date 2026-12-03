// Importar do Prospector antigo (A8, ADR-0022): instrução para gerar o arquivo, leitura do arquivo,
// plano conferido (o que entra, o que já está aqui, o que fica de fora e por quê), gravação só
// depois da confirmação e conferência do que foi gravado. Funciona no app instalado e no navegador.
import { formatWhen, h } from '../lib/dom.js';
import { bus, store } from '../lib/store.js';
import {
  ACTION_WORDS,
  OUT_OF_SCOPE,
  activeImport,
  applyImport,
  cancelImport,
  planImport,
  readExportFile,
} from '../services/importer.js';

const COMMAND = 'node apps/prospector-claude/scripts/exportar-prospector.mjs';
const MAX_ROWS = 200;

export function mount(root) {
  const ui = {
    phase: 'idle', // idle | reading | planned | confirm | writing | done
    error: '',
    data: null,
    plan: null,
    result: null,
    progress: '',
  };

  const choose = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    Object.assign(ui, { phase: 'reading', error: '', data: null, plan: null, result: null });
    render();
    try {
      ui.data = await readExportFile(file);
      ui.plan = planImport(ui.data);
      ui.phase = 'planned';
    } catch (error) {
      ui.error = error?.message || 'Não deu para ler o arquivo.';
      ui.phase = 'idle';
    }
    render();
  };

  const replan = () => {
    if (!ui.data || ui.phase === 'writing') return;
    try {
      ui.plan = planImport(ui.data);
    } catch (error) {
      ui.error = error?.message || 'Não deu para conferir de novo.';
    }
  };

  const write = async () => {
    ui.phase = 'writing';
    ui.progress = '';
    render();
    try {
      ui.result = await applyImport(ui.plan, (done, total) => {
        ui.progress = `${done} de ${total}`;
        const el = root.querySelector('#import-progress');
        if (el) el.textContent = `Gravando: ${ui.progress} itens.`;
      });
      ui.phase = 'done';
    } catch (error) {
      ui.error = error?.message || 'A importação parou.';
      ui.phase = 'planned';
    }
    render();
  };

  // Todas as telas usam o mesmo espaço: depois de sair daqui, a gravação que continua não redesenha.
  let alive = true;
  function render() {
    if (!alive) return;
    root.replaceChildren(
      h(
        'header',
        { class: 'page-head' },
        h(
          'div',
          {},
          h('h1', {}, 'Importar do Prospector antigo'),
          h(
            'p',
            {},
            'Traz para cá a estratégia, as empresas, o "Não contatar", o opt-out de pessoas, as oportunidades e o histórico de contato do Prospector antigo. Nada é gravado antes do seu clique, e o que já está aqui não é sobrescrito.',
          ),
        ),
      ),
      stepExport(),
      stepFile(),
      // replaceChildren escreve "null" na tela; só entra o que existe.
      ...[
        ui.plan && ui.phase !== 'done' ? planView() : null,
        ui.phase === 'done' ? resultView() : null,
      ].filter(Boolean),
    );
  }

  function stepExport() {
    return h(
      'section',
      { class: 'card' },
      h('header', {}, h('h2', {}, '1. Gere o arquivo no computador')),
      h(
        'p',
        { class: 'small' },
        'No PowerShell, na pasta do repositório (C:\\dev\\prospector), rode o comando abaixo. Ele só lê o banco do Prospector antigo, com a chave que já está no .env.local dele (a chave não aparece nem vai para o arquivo), e grava o arquivo na pasta Downloads.',
      ),
      h('pre', { class: 'log' }, COMMAND),
      h(
        'p',
        { class: 'small muted' },
        'O arquivo tem dados de empresas, o texto das mensagens trocadas e o nome de quem pediu opt-out. Depois de importar, apague-o.',
      ),
    );
  }

  function stepFile() {
    // Saiu da tela no meio da gravação e voltou: a importação continua; espera ela acabar.
    const elsewhere = activeImport.running && ui.phase !== 'writing';
    const busy = ui.phase === 'reading' || ui.phase === 'writing' || elsewhere;
    return h(
      'section',
      { class: 'card' },
      h('header', {}, h('h2', {}, '2. Escolha o arquivo')),
      store.state !== 'ready'
        ? h('p', { class: 'small muted' }, 'Espere o app terminar de carregar os dados.')
        : null,
      elsewhere
        ? h(
            'p',
            { class: 'small', role: 'status' },
            `Uma importação começada antes ainda está gravando (${activeImport.done} de ${activeImport.total} itens). Espere ela terminar; o resultado fica no Histórico de ações.`,
          )
        : null,
      h(
        'label',
        { class: 'field' },
        h('span', {}, 'Arquivo exportado (prospector-exportacao-AAAA-MM-DD.json)'),
        h('input', {
          type: 'file',
          accept: '.json,application/json',
          disabled: busy || store.state !== 'ready',
          onchange: choose,
        }),
      ),
      ui.phase === 'reading' ? h('p', { class: 'small muted', role: 'status' }, 'Lendo…') : null,
      ui.error ? h('div', { class: 'box bad', role: 'alert' }, h('p', {}, ui.error)) : null,
    );
  }

  function planView() {
    const p = ui.plan;
    const creates = p.items.filter((x) => x.action === 'create').length;
    const writing = ui.phase === 'writing';
    return h(
      'section',
      { class: 'card' },
      h('header', {}, h('h2', {}, '3. Confira e importe')),
      h(
        'p',
        { class: 'small muted' },
        `Arquivo gerado em ${p.generatedAt ? formatWhen(p.generatedAt) : 'data desconhecida'}.`,
        p.synthetic ? ' Arquivo sintético (teste), não veio do banco.' : '',
      ),
      h(
        'div',
        { class: 'table-wrap' },
        h(
          'table',
          { class: 'usage import-plan' },
          h(
            'thead',
            {},
            h(
              'tr',
              {},
              h('th', { scope: 'col' }, 'O quê'),
              h('th', { class: 'num', scope: 'col' }, 'Entra'),
              h('th', { class: 'num', scope: 'col' }, 'Já está aqui'),
              h('th', { class: 'num', scope: 'col' }, 'Junta'),
              h('th', { class: 'num', scope: 'col' }, 'Fica de fora'),
            ),
          ),
          h(
            'tbody',
            {},
            p.groups.map((g) =>
              h(
                'tr',
                {},
                h('th', { scope: 'row' }, g.label),
                h('td', { class: 'num' }, String(g.create)),
                h('td', { class: 'num' }, String(g.exists)),
                h('td', { class: 'num' }, String(g.link)),
                h('td', { class: 'num' }, String(g.skip)),
              ),
            ),
          ),
        ),
      ),
      p.groups.length
        ? null
        : h('p', { class: 'small muted' }, 'O arquivo não tem nada para importar.'),
      p.demo
        ? h(
            'p',
            { class: 'small muted' },
            `${p.demo} registro(s) de exemplo (DEMO) do app antigo ficam de fora.`,
          )
        : null,
      p.invalid
        ? h(
            'p',
            { class: 'small muted' },
            `${p.invalid} linha(s) do arquivo com identificador fora do padrão ficam de fora.`,
          )
        : null,
      p.personNote
        ? h('div', { class: 'box warn' }, h('p', { class: 'small' }, p.personNote))
        : null,
      h('p', { class: 'small muted' }, OUT_OF_SCOPE),
      details(p),
      writing
        ? h(
            'div',
            { class: 'actions' },
            h('span', { class: 'spinner', 'aria-hidden': 'true' }),
            h(
              'span',
              { id: 'import-progress', role: 'status' },
              `Gravando: ${ui.progress || `0 de ${creates}`} itens.`,
            ),
            h(
              'button',
              {
                class: 'btn ghost small',
                type: 'button',
                disabled: activeImport.canceled,
                onclick: () => {
                  cancelImport();
                  render();
                },
              },
              activeImport.canceled ? 'Parando…' : 'Parar',
            ),
          )
        : ui.phase === 'confirm'
          ? h(
              'div',
              { class: 'box warn' },
              h(
                'p',
                {},
                `Gravar ${creates} item(ns) no armazenamento do app no claude.ai? O que já está aqui não muda. Para desfazer, cada item terá de ser apagado à mão.`,
              ),
              h(
                'p',
                { class: 'small' },
                'Os dados de empresas, as mensagens trocadas e os códigos de opt-out passam a ficar no armazenamento do claude.ai (Anthropic), fora do Brasil, como o resto do app.',
              ),
              h(
                'div',
                { class: 'actions' },
                h('button', { class: 'btn', type: 'button', onclick: write }, 'Gravar agora'),
                h(
                  'button',
                  {
                    class: 'btn ghost',
                    type: 'button',
                    onclick: () => {
                      ui.phase = 'planned';
                      render();
                    },
                  },
                  'Voltar',
                ),
              ),
            )
          : h(
              'div',
              { class: 'actions' },
              h(
                'button',
                {
                  class: 'btn',
                  type: 'button',
                  disabled: !creates,
                  onclick: () => {
                    ui.phase = 'confirm';
                    render();
                  },
                },
                creates ? `Importar ${creates} item(ns)` : 'Nada novo para importar',
              ),
            ),
    );
  }

  function details(p) {
    return h(
      'div',
      {},
      p.groups.map((g) => {
        const list = p.items.filter((x) => x.group === g.key);
        return h(
          'details',
          {},
          h('summary', {}, `${g.label} (${list.length})`),
          h(
            'ul',
            { class: 'bullets small' },
            list
              .slice(0, MAX_ROWS)
              .map((x) =>
                h(
                  'li',
                  {},
                  h('strong', {}, x.label),
                  ` · ${ACTION_WORDS[x.action]}`,
                  x.reason ? ` · ${x.reason}` : '',
                  x.note ? ` · ${x.note}` : '',
                ),
              ),
            list.length > MAX_ROWS
              ? h('li', { class: 'muted' }, `E mais ${list.length - MAX_ROWS}.`)
              : null,
          ),
        );
      }),
    );
  }

  function resultView() {
    const r = ui.result;
    const ok = !r.failed.length && !r.canceled && !r.verified.missing.length;
    const lia = ui.plan.items.some((x) => x.group === 'lia' && x.written);
    const companies = ui.plan.items.some((x) => x.group === 'empresas' && x.written);
    return h(
      'section',
      { class: 'card' },
      h('header', {}, h('h2', {}, ok ? 'Importação concluída' : 'Importação incompleta')),
      h(
        'div',
        { class: `box ${ok ? 'ok' : 'warn'}`, role: 'status' },
        h(
          'p',
          {},
          `${r.written} item(ns) gravado(s); ${r.verified.found} conferido(s) lendo de volta do armazenamento.`,
          r.already ? ` ${r.already} já estava(m) aqui e não mudou(aram).` : '',
          r.canceled ? ' Você parou a importação antes do fim.' : '',
        ),
        r.failed.length
          ? h(
              'ul',
              { class: 'small' },
              r.failed
                .slice(0, 20)
                .map((f) => h('li', {}, `${f.label}: não gravou. ${f.message || ''}`.trim())),
            )
          : null,
        r.verified.missing.length
          ? h(
              'p',
              { class: 'small' },
              `Não encontrados na conferência: ${r.verified.missing.slice(0, 10).join(', ')}.`,
            )
          : null,
      ),
      h(
        'ul',
        { class: 'bullets small' },
        lia
          ? h(
              'li',
              {},
              'A LIA entrou como rascunho: revise em Conformidade e aprove para liberar as abordagens.',
            )
          : null,
        companies
          ? h(
              'li',
              {},
              'As empresas entraram sem dossiê: investigue de novo com o Claude as que estiverem em conversa.',
            )
          : null,
        ok
          ? h('li', {}, 'Apague o arquivo exportado da pasta Downloads.')
          : h(
              'li',
              {},
              'Escolha o mesmo arquivo de novo para gravar o que faltou; o que já entrou não se repete. Quando tudo tiver entrado, apague o arquivo da pasta Downloads.',
            ),
      ),
    );
  }

  render();
  // O plano depende do que já está aqui: confere de novo quando os dados mudam.
  const offs = ['companies', 'strategy', 'relationship'].map((ev) =>
    bus.on(ev, () => {
      if (ui.phase === 'planned') {
        replan();
        render();
      }
    }),
  );
  // Enquanto uma importação começada antes grava, atualiza o andamento e libera o campo no fim.
  const timer = setInterval(() => {
    if (ui.phase !== 'writing' && (activeImport.running || ui.waiting)) {
      ui.waiting = activeImport.running;
      render();
    }
  }, 1000);
  return {
    destroy: () => {
      alive = false;
      clearInterval(timer);
      offs.forEach((off) => off());
    },
  };
}
