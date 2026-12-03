// Peças de tela das fatias A3 em diante: cabeçalho com volta, cartão, selo, estado vazio,
// histórico de versões, checklist de prontidão e o aviso que sobrevive a uma troca de tela.
import { formatWhen, h, icon } from '../lib/dom.js';

/** Aviso para a próxima tela (como o ?aviso= do app atual). Lido uma vez. */
let pendingFlash = null;
export function flash(text, tone = 'ok') {
  pendingFlash = { text, tone };
}
export function takeFlash() {
  const f = pendingFlash;
  pendingFlash = null;
  return f ? h('div', { class: `box ${f.tone}`, role: 'status' }, f.text) : null;
}

export function go(hash) {
  if (location.hash === hash) window.dispatchEvent(new HashChangeEvent('hashchange'));
  else location.hash = hash;
}

export function badge(text, tone = '') {
  return h('span', { class: `badge ${tone}`.trim() }, text);
}

export function pageHead({ back, title, sub, badges = [], actions = [] }) {
  return h(
    'header',
    { class: 'page-head' },
    h(
      'div',
      {},
      back ? h('a', { class: 'd-back small', href: back[0] }, `← ${back[1]}`) : null,
      h('h1', {}, title, badges.length ? h('span', { class: 'head-badges' }, badges) : null),
      sub ? h('p', {}, sub) : null,
    ),
    actions.length ? h('div', { class: 'actions' }, actions) : null,
  );
}

export function card(title, opts = {}, ...kids) {
  const { desc = '', actions = [], id = null, tone = '' } = opts;
  return h(
    'section',
    { class: `card ${tone}`.trim(), id },
    h(
      'header',
      {},
      h('div', {}, h('h2', {}, title), desc ? h('p', { class: 'small muted' }, desc) : null),
      actions.length ? h('div', { class: 'card-actions' }, actions) : null,
    ),
    ...kids,
  );
}

export function emptyState(title, text = '', action = null) {
  return h(
    'div',
    { class: 'empty-state' },
    h('strong', {}, title),
    text ? h('span', {}, text) : null,
    action,
  );
}

export const loading = (text = 'Carregando…') => h('p', { class: 'muted', role: 'status' }, text);

/**
 * Histórico de versões: carrega sob demanda e mostra vN, "atual" e a data.
 * `load` devolve [{version, createdAt}] já na ordem (mais recente primeiro).
 */
export function versionHistory(title, desc, load, describe = null) {
  const body = h('div', {}, loading());
  const el = card(title, { desc }, body);
  load()
    .then((versions) => {
      body.replaceChildren(
        versions.length
          ? h(
              'ul',
              { class: 'rows' },
              versions.map((v, i) =>
                h(
                  'li',
                  {},
                  h(
                    'div',
                    { class: 'row-item' },
                    h(
                      'div',
                      { class: 'main' },
                      h(
                        'span',
                        { class: 'title' },
                        `v${v.version}`,
                        i === 0 ? ' ' : '',
                        i === 0 ? badge('atual', 'accent') : null,
                      ),
                      h(
                        'span',
                        { class: 'sub' },
                        `Salva em ${formatWhen(v.createdAt)}`,
                        describe ? ` · ${describe(v)}` : '',
                      ),
                    ),
                  ),
                ),
              ),
            )
          : h('p', { class: 'muted small' }, 'Nenhuma versão salva ainda.'),
      );
    })
    .catch(() =>
      body.replaceChildren(
        h('p', { class: 'muted small' }, 'Não foi possível ler as versões agora.'),
      ),
    );
  return el;
}

/** Aviso de texto padrão que ainda não foi salvo. */
export function draftNotice(text) {
  return h(
    'div',
    { class: 'box warn' },
    h('strong', {}, 'Padrão do Prospector — revise antes de salvar'),
    h('p', {}, text),
  );
}

/** Lista de verificação de um portão de prontidão ({ready, items}). */
export function checklist(gate, { resolve = () => null, summary = null } = {}) {
  return h(
    'ul',
    { class: 'checklist' },
    summary,
    gate.items.map((item) => {
      const href = item.ok ? null : resolve(item.code);
      return h(
        'li',
        { class: item.ok ? 'ok' : item.blocking ? 'missing' : 'optional' },
        h(
          'span',
          { class: 'mark', 'aria-hidden': 'true' },
          icon(item.ok ? 'check' : item.blocking ? 'xcircle' : 'circle', 16),
        ),
        h(
          'div',
          {},
          h(
            'span',
            { class: 'ck-label' },
            item.label,
            !item.blocking ? h('span', { class: 'muted small' }, ' (recomendado)') : null,
            h('span', { class: 'sr-only' }, item.ok ? ': atendido' : ': falta'),
          ),
          h('span', { class: 'ck-detail small muted' }, item.detail),
        ),
        href ? h('a', { class: 'btn small ghost', href }, 'Resolver') : null,
      );
    }),
  );
}

// quiet: o primeiro botão fica discreto (listas longas); a confirmação continua em destaque.
export function confirmButton(
  label,
  { confirm, yes, onYes, danger = true, small = true, quiet = false },
) {
  const wrap = h('span', { class: 'confirm-wrap' });
  const ask = () =>
    wrap.replaceChildren(
      h('span', { class: 'small' }, confirm, ' '),
      h(
        'button',
        {
          type: 'button',
          class: `btn ${danger ? 'danger' : 'accent'} ${small ? 'small' : ''}`,
          onclick: async (e) => {
            e.currentTarget.disabled = true;
            try {
              await onYes();
            } finally {
              // Se a tela continuou (erro ou nada mudou), volta ao botão inicial.
              if (wrap.isConnected) reset();
            }
          },
        },
        yes,
      ),
      h('button', { type: 'button', class: 'btn ghost small', onclick: reset }, 'Cancelar'),
    );
  const reset = () =>
    wrap.replaceChildren(
      h(
        'button',
        {
          type: 'button',
          class: `btn ${quiet ? 'ghost' : danger ? 'danger' : ''} ${small ? 'small' : ''}`,
          onclick: ask,
        },
        label,
      ),
    );
  reset();
  return wrap;
}
