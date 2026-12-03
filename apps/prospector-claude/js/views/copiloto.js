// Copiloto (A5): conversas salvas e a resposta do Claude Code ao vivo. Rotas: #copiloto (conversa
// nova) e #copiloto-<id>. Texto do Claude entra como texto: só **negrito**, listas e links https
// viram marcação, montada com textContent (nunca innerHTML).
import { formatDuration, formatWhen, h, icon, link, syncChildren } from '../lib/dom.js';
import { engine } from '../lib/engine.js';
import { bus, dbMessage, store } from '../lib/store.js';
import { hrefFor } from '../nav.js';
import {
  activeCopilot,
  archiveThread,
  busy,
  cancelPending,
  cancelTurn,
  renameThread,
  runProposal,
  sendMessage,
  threadById,
  watchMessages,
} from '../services/copilot.js';
import { researchById } from '../services/research.js';
import { badge, emptyState, go, loading, pageHead } from '../ui/parts.js';
import { RESEARCH_STATUS_LABELS } from '../vendor/dominio.js';

const EXAMPLES = [
  'O que eu tenho para fazer hoje em Conversas?',
  'Quais empresas investigadas têm o melhor ângulo para abordar agora?',
  'Encontre 50 psicólogos em Curitiba para apresentar a Blummy',
  'Escreva um follow-up curto para quem não respondeu há uma semana',
];

// -----------------------------------------------------------------------------
// Texto com marcação mínima
// -----------------------------------------------------------------------------

function inline(text) {
  const out = [];
  const re = /\*\*([^*\n]+)\*\*|(https:\/\/[^\s<>()"']+[^\s<>()"'.,;:!?])/g;
  let last = 0;
  let m;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    if (m[1]) out.push(h('strong', {}, m[1]));
    else out.push(link(m[2], m[2]));
    last = re.lastIndex;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export function richText(text) {
  const blocks = [];
  let list = null;
  let para = [];
  const flush = () => {
    if (para.length) blocks.push(h('p', {}, inline(para.join('\n'))));
    para = [];
  };
  for (const raw of String(text || '').split('\n')) {
    const line = raw.replace(/\s+$/, '');
    const bullet = /^\s*[-•*]\s+(.*)$/.exec(line);
    const num = /^\s*(\d{1,3})[.)]\s+(.*)$/.exec(line);
    if (bullet || num) {
      flush();
      const kind = bullet ? 'ul' : 'ol';
      if (!list || list.tagName.toLowerCase() !== kind) {
        list = h(kind, {});
        if (num && Number(num[1]) > 1) list.setAttribute('start', num[1]);
        blocks.push(list);
      }
      list.append(h('li', {}, inline(bullet ? bullet[1] : num[2])));
      continue;
    }
    list = null;
    if (!line.trim()) flush();
    else para.push(line);
  }
  flush();
  return h('div', { class: 'rich' }, blocks);
}

// -----------------------------------------------------------------------------
// Tela
// -----------------------------------------------------------------------------

export function mount(root, route) {
  const s = {
    route,
    messages: [],
    loaded: false,
    error: '',
    stop: null,
    showArchived: false,
    renaming: false,
    notice: '',
    draft: '',
  };
  const threadId = () => s.route.param || null;

  const subscribe = () => {
    s.stop?.();
    s.stop = null;
    s.messages = [];
    nodes.clear();
    s.loaded = !threadId();
    s.error = '';
    if (!threadId() || !store.db) return;
    s.stop = () => {}; // marca a assinatura antes da primeira resposta
    s.stop = watchMessages(
      threadId(),
      (docs) => {
        const first = !s.loaded;
        s.messages = docs;
        s.loaded = true;
        if (first) renderChat();
        else refreshList();
      },
      (state, message) => {
        if (state === 'error') {
          s.error = message;
          s.loaded = true;
          renderChat();
        }
      },
    );
  };

  const shell = h('div', { class: 'copilot' });
  const side = h('aside', { class: 'copilot-side', 'aria-label': 'Conversas' });
  const chat = h('section', { class: 'copilot-chat card' });
  shell.append(side, chat);

  const render = () => {
    if (!store.db) {
      root.replaceChildren(
        pageHead({ title: 'Copiloto' }),
        h('div', { class: 'box warn' }, 'Abra o app pelo claude.ai para conversar com o Copiloto.'),
      );
      return;
    }
    // O banco pode ficar pronto depois que a tela abriu: assina a conversa nessa hora.
    if (!s.stop && threadId()) subscribe();
    root.replaceChildren(
      pageHead({
        title: 'Copiloto',
        sub: 'Pergunte sobre os seus dados, peça pesquisas na internet e rascunhos. O Copiloto lê os dados do app e pesquisa; ações só acontecem com o seu clique.',
        actions: [
          h(
            'a',
            { class: 'btn small', href: '#pessoas' },
            icon('search', 14),
            'Pesquisas de pessoas',
          ),
        ],
      }),
      shell,
    );
    renderSide();
    renderChat();
  };

  function renderSide() {
    const threads = store.copilot.threads.filter((t) => !!t.archived === s.showArchived);
    side.replaceChildren(
      h(
        'a',
        {
          class: 'btn accent small',
          href: '#copiloto',
          'aria-current': threadId() ? null : 'page',
        },
        icon('plus', 14),
        'Nova conversa',
      ),
      h(
        'div',
        { class: 'copilot-filter', role: 'group', 'aria-label': 'Mostrar' },
        [
          [false, 'Abertas'],
          [true, 'Arquivadas'],
        ].map(([value, label]) =>
          h(
            'button',
            {
              type: 'button',
              class: 'btn ghost small',
              'aria-pressed': s.showArchived === value ? 'true' : 'false',
              onclick: () => {
                s.showArchived = value;
                renderSide();
              },
            },
            label,
          ),
        ),
      ),
      !store.copilot.ready
        ? loading()
        : threads.length
          ? h(
              'ul',
              { class: 'copilot-threads' },
              threads.map((t) =>
                h(
                  'li',
                  {},
                  h(
                    'a',
                    {
                      href: hrefFor('copiloto', t.id),
                      'aria-current': t.id === threadId() ? 'page' : null,
                    },
                    h('span', { class: 'lbl' }, t.title),
                    h('span', { class: 'small muted' }, formatWhen(t.lastMessageAt || t.updatedAt)),
                  ),
                ),
              ),
            )
          : h(
              'p',
              { class: 'small muted' },
              s.showArchived ? 'Nenhuma conversa arquivada.' : 'Nenhuma conversa ainda.',
            ),
    );
  }

  function chatHead(thread) {
    if (!thread) return h('header', { class: 'chat-head' }, h('h2', {}, 'Conversa nova'));
    if (s.renaming) {
      const input = h('input', {
        type: 'text',
        value: thread.title,
        maxlength: 120,
        'aria-label': 'Nome da conversa',
      });
      const form = h(
        'form',
        {
          class: 'chat-rename',
          onsubmit: async (e) => {
            e.preventDefault();
            try {
              await renameThread(thread.id, input.value);
              s.renaming = false;
              s.notice = '';
            } catch (error) {
              s.notice = error?.code ? dbMessage(error) : error.message;
            }
            renderChat();
            renderSide();
            chat.querySelector(s.renaming ? '.chat-rename input' : '.chat-head button')?.focus();
          },
        },
        input,
        h('button', { class: 'btn small accent', type: 'submit' }, 'Salvar'),
        h(
          'button',
          {
            class: 'btn small ghost',
            type: 'button',
            onclick: () => {
              s.renaming = false;
              renderChat();
              chat.querySelector('.chat-head button')?.focus();
            },
          },
          'Cancelar',
        ),
      );
      return h('header', { class: 'chat-head' }, form);
    }
    return h(
      'header',
      { class: 'chat-head', 'data-archived': thread.archived ? '1' : null },
      h('h2', {}, thread.title, thread.archived ? badge('arquivada') : null),
      h(
        'div',
        { class: 'card-actions' },
        h(
          'button',
          {
            class: 'btn ghost small',
            type: 'button',
            onclick: () => {
              s.renaming = true;
              renderChat();
              const input = chat.querySelector('.chat-rename input');
              input?.focus();
              input?.select();
            },
          },
          'Renomear',
        ),
        h(
          'button',
          {
            class: 'btn ghost small',
            type: 'button',
            onclick: async () => {
              try {
                await archiveThread(thread.id, !thread.archived);
              } catch (error) {
                s.notice = dbMessage(error);
                renderChat();
              }
            },
          },
          thread.archived ? 'Reabrir' : 'Arquivar',
        ),
      ),
    );
  }

  let list = null;
  function listKids() {
    const id = threadId();
    const kids = [];
    if (!s.loaded) kids.push(loading());
    else if (!s.messages.length && !activeCopilot.pending) kids.push(intro());
    for (const m of s.messages) kids.push(messageNode(m, id));
    const live = liveView(id);
    if (live) kids.push(live);
    return kids;
  }

  // Nós das mensagens guardados por id: a lista só troca o que mudou. Assim o leitor de tela não
  // relê a conversa a cada pedaço da resposta e um "Consultas feitas" aberto continua aberto.
  const nodes = new Map();
  function messageNode(m, id) {
    const r = m.researchId ? researchById(m.researchId) : null;
    const sig = JSON.stringify([m, r && [r.status, r.foundCount, r.requestedCount]]);
    const hit = nodes.get(m.id);
    if (hit && hit.sig === sig) return hit.node;
    const node = messageView(m, id);
    nodes.set(m.id, { sig, node });
    return node;
  }

  /** Só a lista de mensagens (a caixa de texto não perde o foco enquanto a resposta chega). */
  function refreshList() {
    if (!list?.isConnected) return renderChat();
    const atBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 120;
    syncChildren(list, listKids());
    if (atBottom) list.scrollTop = list.scrollHeight;
    const button = chat.querySelector('.chat-compose button[type=submit]');
    if (button) button.disabled = busy();
  }

  function renderChat() {
    const id = threadId();
    const thread = id ? threadById(id) : null;
    if (id && store.copilot.ready && !thread) {
      chat.replaceChildren(
        emptyState(
          'Conversa não encontrada',
          'Ela pode ter sido excluída.',
          h('a', { class: 'btn small', href: '#copiloto' }, 'Começar outra'),
        ),
      );
      return;
    }
    const focused = document.activeElement?.name === 'message';
    const kids = [chatHead(thread)];
    if (s.notice) kids.push(h('div', { class: 'box warn', role: 'alert' }, s.notice));
    if (s.error) kids.push(h('div', { class: 'box warn', role: 'alert' }, s.error));
    list = h('div', {
      class: 'chat-list',
      role: 'log',
      'aria-live': 'polite',
      'aria-relevant': 'additions',
    });
    list.replaceChildren(...listKids());
    kids.push(list, composer(thread));
    chat.replaceChildren(...kids);
    list.scrollTop = list.scrollHeight;
    if (focused) {
      const area = chat.querySelector('textarea');
      area?.focus();
      area?.setSelectionRange(area.value.length, area.value.length);
    }
  }

  function intro() {
    return h(
      'div',
      { class: 'chat-intro' },
      h('p', { class: 'muted' }, 'Comece por uma pergunta. Alguns exemplos:'),
      h(
        'div',
        { class: 'chat-examples' },
        EXAMPLES.map((text) =>
          h(
            'button',
            {
              type: 'button',
              class: 'btn ghost small',
              onclick: () => {
                const area = chat.querySelector('textarea');
                if (area) {
                  area.value = text;
                  area.focus();
                }
              },
            },
            text,
          ),
        ),
      ),
    );
  }

  // Balão da resposta em andamento: criado uma vez e atualizado no lugar (o botão Parar não é
  // recriado a cada segundo, então o clique e o foco do teclado não se perdem). O texto parcial
  // fica fora do anúncio do leitor de tela; a resposta final entra na lista e é lida uma vez.
  let live = null;
  function liveView(id) {
    if (activeCopilot.pending?.threadId === id && id) {
      if (live?.mode !== 'pending' || live.id !== id) {
        const label = h('p', { class: 'small muted' });
        const el = h(
          'div',
          { class: 'msg assistant live' },
          label,
          h(
            'button',
            { class: 'btn ghost small', type: 'button', onclick: cancelPending },
            'Desistir da pergunta',
          ),
        );
        live = { mode: 'pending', id, el, label };
      }
      live.label.textContent = `Esperando o Claude Code terminar a tarefa atual (${engine.run?.label || 'outra tarefa'}). Sua pergunta vai em seguida.`;
      return live.el;
    }
    if (!activeCopilot.threadId || activeCopilot.threadId !== id) {
      live = null;
      return null;
    }
    if (live?.mode !== 'active' || live.id !== id) {
      const body = h('div', { 'aria-live': 'off' });
      const status = h('span', { 'aria-live': 'off' });
      const el = h(
        'div',
        { class: 'msg assistant live' },
        h('span', { class: 'sr-only' }, 'O Copiloto está respondendo.'),
        body,
        h(
          'div',
          { class: 'msg-foot small muted' },
          h('span', { class: 'pulse', 'aria-hidden': 'true' }),
          status,
          h('button', { class: 'btn ghost small', type: 'button', onclick: cancelTurn }, 'Parar'),
        ),
      );
      live = { mode: 'active', id, el, body, status, shown: null };
    }
    const shown = activeCopilot.live
      ? `t:${activeCopilot.live}`
      : `a:${activeCopilot.activity || ''}`;
    if (shown !== live.shown) {
      live.shown = shown;
      live.body.replaceChildren(
        activeCopilot.live
          ? richText(activeCopilot.live)
          : h('p', { class: 'muted' }, activeCopilot.activity || 'Pensando…'),
      );
    }
    const run = engine.run;
    const elapsed = run ? formatDuration(Date.now() - run.startedAt) || '0 s' : '';
    const last = run?.log?.at(-1);
    live.status.textContent = [elapsed, last && last.kind !== 'text' ? activityText(last) : '']
      .filter(Boolean)
      .join(' · ');
    return live.el;
  }

  function composer(thread) {
    const ready = engine.status === 'ready';
    const area = h('textarea', {
      name: 'message',
      rows: 3,
      maxlength: 4000,
      placeholder: ready
        ? 'Escreva para o Copiloto. Enter envia; Shift + Enter quebra a linha.'
        : 'O Claude Code não está pronto (veja o aviso no topo). Pesquisa de pessoas e mudanças nela funcionam mesmo assim.',
      'aria-label': 'Mensagem para o Copiloto',
      onkeydown: (e) => {
        if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
          e.preventDefault();
          form.requestSubmit();
        }
      },
      oninput: (e) => (s.draft = e.target.value),
    });
    area.value = s.draft;
    const sending = busy();
    const form = h(
      'form',
      {
        class: 'chat-compose',
        onsubmit: async (e) => {
          e.preventDefault();
          const text = area.value;
          if (!text.trim() || busy()) return;
          s.notice = '';
          const button = form.querySelector('button[type=submit]');
          button.disabled = true;
          try {
            const tid = await sendMessage(thread?.id || null, text);
            s.draft = '';
            area.value = '';
            if (!thread) go(hrefFor('copiloto', tid));
            else renderChat();
          } catch (error) {
            s.notice = error?.code ? dbMessage(error) : error.message;
            renderChat();
          } finally {
            button.disabled = false;
          }
        },
      },
      area,
      h(
        'div',
        { class: 'chat-compose-row' },
        h(
          'span',
          { class: 'small muted' },
          'O Copiloto lê um retrato dos dados do app e pode pesquisar na internet. Ele não envia nada.',
        ),
        h(
          'button',
          { class: 'btn accent', type: 'submit', disabled: sending || (thread?.archived ?? false) },
          icon('send', 14),
          'Enviar',
        ),
      ),
    );
    if (thread?.archived)
      return h(
        'p',
        { class: 'small muted chat-compose' },
        'Conversa arquivada. Reabra para continuar.',
      );
    return form;
  }

  function messageView(m, id) {
    if (m.role === 'user')
      return h('div', { class: 'msg user' }, h('p', { class: 'pre' }, m.content));
    const kids = [];
    if (m.status === 'failed') kids.push(h('div', { class: 'box warn' }, m.content));
    else kids.push(richText(m.content));
    if (m.status === 'failed' && m.partial)
      kids.push(
        h(
          'details',
          { class: 'fold' },
          h('summary', {}, 'O que chegou antes da falha'),
          richText(m.partial),
        ),
      );
    if (m.status === 'interrupted') kids.push(badge('interrompida por você', 'warning'));
    if (m.researchId) kids.push(researchCard(m.researchId));
    if (m.proposals?.length) kids.push(proposalsView(m, id));
    const trail = trailView(m);
    if (trail) kids.push(trail);
    return h('div', { class: 'msg assistant' }, kids);
  }

  function researchCard(researchId) {
    const r = researchById(researchId);
    return h(
      'div',
      { class: 'msg-research' },
      icon('search', 16),
      h(
        'span',
        {},
        r
          ? `${RESEARCH_STATUS_LABELS[r.status]} · ${r.foundCount} de ${r.requestedCount} achados`
          : 'Pesquisa de pessoas',
      ),
      h('a', { class: 'btn small', href: hrefFor('pessoas', researchId) }, 'Ver a pesquisa'),
    );
  }

  function proposalsView(m, id) {
    return h(
      'div',
      { class: 'msg-proposals' },
      h('p', { class: 'small muted' }, 'Propostas (só acontecem se você confirmar):'),
      m.proposals.map((p, index) =>
        h(
          'div',
          { class: 'proposal' },
          h(
            'div',
            {},
            h('strong', {}, p.label),
            p.why ? h('p', { class: 'small muted' }, p.why) : null,
          ),
          p.done
            ? h(
                'span',
                { class: 'small' },
                badge('feito', 'success'),
                ' ',
                p.done.href
                  ? h('a', { href: p.done.href }, p.done.result || 'Abrir')
                  : p.done.result,
              )
            : h(
                'button',
                {
                  type: 'button',
                  class: 'btn small',
                  onclick: async (e) => {
                    const button = e.currentTarget;
                    button.disabled = true;
                    try {
                      const href = await runProposal(id, m, index);
                      if (href) go(href);
                    } catch (error) {
                      // O nó da mensagem é reaproveitado: o botão volta a valer para tentar de novo.
                      button.disabled = false;
                      s.notice = error?.code ? dbMessage(error) : error.message;
                      renderChat();
                    }
                  },
                },
                p.kind === 'prepare_approach' ? 'Abrir' : 'Confirmar',
              ),
        ),
      ),
    );
  }

  function trailView(m) {
    const t = m.trail;
    if (!t || (!t.searches?.length && !t.pages?.length && !t.files?.length)) {
      return m.usage ? h('p', { class: 'small muted msg-meta' }, metaText(m)) : null;
    }
    return h(
      'details',
      { class: 'fold msg-trail' },
      h(
        'summary',
        {},
        `Consultas feitas pelo Copiloto: ${[
          t.searches?.length ? `${t.searches.length} busca(s)` : '',
          t.pages?.length ? `${t.pages.length} página(s)` : '',
          t.files?.length ? `${t.files.length} leitura(s) dos dados` : '',
        ]
          .filter(Boolean)
          .join(', ')}`,
      ),
      t.searches?.length
        ? h(
            'div',
            {},
            h('p', { class: 'small muted' }, 'Buscas'),
            h(
              'ul',
              { class: 'bullets small' },
              t.searches.map((q) => h('li', {}, q)),
            ),
          )
        : null,
      t.pages?.length
        ? h(
            'div',
            {},
            h('p', { class: 'small muted' }, 'Páginas'),
            h(
              'ul',
              { class: 'bullets small' },
              t.pages.map((p) =>
                h('li', {}, link(p.url, p.url), p.ok === false ? ' (não abriu)' : ''),
              ),
            ),
          )
        : null,
      t.files?.length
        ? h(
            'div',
            {},
            h('p', { class: 'small muted' }, 'Dados do app lidos'),
            h(
              'ul',
              { class: 'bullets small' },
              t.files.map((f) => h('li', {}, fileLabel(f))),
            ),
          )
        : null,
      h('p', { class: 'small muted' }, metaText(m)),
    );
  }

  const offs = [
    bus.on('copilot', () => {
      if (!shell.isConnected) return render();
      renderSide();
      const head = chat.querySelector('.chat-head');
      const thread = threadById(threadId());
      if (s.renaming) return;
      // Arquivar ou reabrir muda também a caixa de texto: aí redesenha a conversa inteira.
      const archivedNow = !!thread?.archived;
      if (head && thread && archivedNow === !!head.dataset.archived) {
        const focused = head.contains(document.activeElement)
          ? document.activeElement.textContent
          : null;
        const fresh = chatHead(thread);
        head.replaceWith(fresh);
        if (focused)
          [...fresh.querySelectorAll('button')].find((b) => b.textContent === focused)?.focus();
      } else if (thread || !list?.isConnected) {
        const back = document.activeElement?.closest?.('.chat-head') ? 'focus' : '';
        renderChat();
        if (back) chat.querySelector('.chat-head button:last-child')?.focus();
      }
    }),
    bus.on('copilot-live', () => !s.renaming && refreshList()),
    bus.on('research', () => !s.renaming && refreshList()),
    bus.on('engine', () => !s.renaming && renderChat()),
  ];
  // O andamento (tempo, última consulta) é redesenhado a cada segundo enquanto o Claude responde.
  const tick = setInterval(() => {
    // Atualiza no lugar o tempo e a última consulta do balão em andamento.
    if (activeCopilot.threadId === threadId() && !s.renaming && list?.isConnected)
      liveView(threadId());
  }, 1000);
  subscribe();
  render();
  return {
    update(next) {
      const changed = next.param !== s.route.param;
      s.route = next;
      if (changed) {
        s.renaming = false;
        s.notice = '';
        subscribe();
      }
      render();
    },
    destroy: () => {
      clearInterval(tick);
      s.stop?.();
      offs.forEach((off) => off());
    },
  };
}

function activityText(entry) {
  if (entry.kind === 'file') {
    const [tool, ...rest] = String(entry.text).split(' ');
    return `Lendo os dados: ${fileLabel({ tool, what: rest.join(' ') })}`.slice(0, 120);
  }
  const labels = {
    search: 'Buscando',
    fetch: 'Lendo',
    file: 'Lendo os dados',
    ok: 'Lido',
    fail: 'Não abriu',
  };
  return `${labels[entry.kind] || ''} ${entry.text}`.trim().slice(0, 120);
}

function fileLabel(f) {
  const name =
    String(f.what || '')
      .split(/[\\/]/)
      .pop() || f.what;
  return f.tool === 'Read' ? name : `${f.tool === 'Grep' ? 'Procurou' : 'Listou'} ${name}`;
}

function metaText(m) {
  const u = m.usage || {};
  return [
    m.model ? `Modelo: ${m.model}` : '',
    u.durationMs ? `tempo: ${formatDuration(u.durationMs)}` : '',
    typeof u.costUsd === 'number'
      ? `equivalente na API: US$ ${u.costUsd.toFixed(2)} (pago pela assinatura)`
      : '',
    m.promptVersion || '',
  ]
    .filter(Boolean)
    .join(' · ');
}
