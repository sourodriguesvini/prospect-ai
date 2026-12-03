// Telas que ainda não foram portadas: dizem o que trazem (como no Prospector) e em que fatia
// chegam. Nada de tela falsa nem dado de exemplo (regras 4 e 8). Rota desconhecida cai aqui.
import { h, icon } from '../lib/dom.js';

/** Vazio desde a A6: todas as telas do menu já foram portadas. Fica para a próxima que chegar. */
export const PLANNED = {};

export function mount(root, route) {
  const p = PLANNED[route.name];
  if (!p) {
    root.replaceChildren(
      h(
        'div',
        { class: 'card' },
        h('h1', {}, 'Tela não encontrada'),
        h('a', { class: 'btn small', href: '#hoje' }, 'Ir para Hoje'),
      ),
    );
    return {};
  }
  root.replaceChildren(
    h('header', { class: 'page-head' }, h('div', {}, h('h1', {}, p.title), h('p', {}, p.intro))),
    h(
      'section',
      { class: 'card planned' },
      h(
        'header',
        {},
        h('h2', {}, 'Chega na fatia ', p.slice),
        h('span', { class: 'badge accent' }, 'em construção'),
      ),
      h(
        'p',
        { class: 'muted' },
        'Esta tela ainda não foi portada para o app com o Claude Code. Ela vai ter o mesmo que o Prospector já tem:',
      ),
      h(
        'ul',
        {},
        p.items.map((item) => h('li', {}, item)),
      ),
      h(
        'p',
        { class: 'small muted' },
        'Enquanto isso, o Prospector antigo (D:\\Prospector) continua com esta função. O plano das fatias está em docs/18-prospector-claude-paridade.md.',
      ),
      h(
        'div',
        { class: 'row', style: 'display:flex; gap:8px; flex-wrap:wrap' },
        h('a', { class: 'btn small', href: '#empresas' }, icon('building', 14), 'Ir para Empresas'),
        h('a', { class: 'btn ghost small', href: '#hoje' }, 'Voltar para Hoje'),
      ),
    ),
  );
  return {};
}
