// Checklist de prontidão (Estratégia, Conversas e Aprovações): o mesmo `assessReadiness` do
// Prospector, com o link "Resolver" de cada item para a tela que o resolve.
import { h } from '../lib/dom.js';
import { offerById, offerName, readiness } from '../services/strategy.js';
import { badge, checklist } from './parts.js';

export function resolveFor(gate) {
  const offerId = gate.offerId;
  return (code) => {
    switch (code) {
      case 'offer_complete':
        return offerId ? `#oferta-editar-${offerId}` : '#oferta-nova';
      case 'rubric':
        return offerId ? `#rubrica-${offerId}` : '#oferta-nova';
      case 'scoring_model':
        return offerId ? `#score-${offerId}` : '#oferta-nova';
      case 'offer_active':
      case 'icp_active':
        return offerId ? `#oferta-${offerId}` : '#oferta-nova';
      case 'voice_guide':
        return '#voz';
      case 'contact_policy':
        return '#optout';
      case 'lia_approved':
        return '#conformidade';
      case 'public_case':
        return '#cases';
      default:
        return null;
    }
  };
}

const missing = (gate) => gate.items.filter((i) => !i.ok && i.blocking).length;

/** As duas listas da Estratégia: "Para descobrir empresas" e "Para abordar pessoas". */
export function readinessPanels() {
  const r = readiness();
  const offer = r.discover.offerId ? offerById(r.discover.offerId) : null;
  const discoverMissing = missing(r.discover);
  const approachMissing = missing(r.approach);
  const resolve = resolveFor(r.discover);
  const discoverSummary = {
    code: 'discover_all',
    label: 'Tudo de "Para descobrir empresas"',
    ok: r.discover.ready,
    blocking: true,
    detail: r.discover.ready
      ? 'Oferta, rubrica, modelo de score e ICP ativos.'
      : `Faltam ${discoverMissing} ${discoverMissing === 1 ? 'item' : 'itens'} na lista ao lado.`,
  };
  return h(
    'div',
    { class: 'grid-2 readiness' },
    h(
      'div',
      { class: 'ready-col' },
      h(
        'h3',
        {},
        'Para descobrir empresas ',
        r.discover.ready
          ? badge('Completo', 'success')
          : badge(`Incompleto · faltam ${discoverMissing}`, 'warning'),
      ),
      offer
        ? h('p', { class: 'small muted' }, `Avaliado com a oferta "${offerName(offer)}".`)
        : null,
      checklist(r.discover, { resolve }),
      h(
        'p',
        { class: 'small muted' },
        r.discover.ready
          ? 'Oferta ativa e completa, com rubrica, modelo de score e ICP ativo: a pesquisa compara cada empresa com o seu cliente ideal.'
          : 'Não impede a pesquisa. Sem oferta e ICP ativos, o Descobrir roda, mas não compara as empresas com o seu cliente ideal.',
      ),
    ),
    h(
      'div',
      { class: 'ready-col' },
      h(
        'h3',
        {},
        'Para abordar pessoas ',
        r.approach.ready
          ? badge('Liberado', 'success')
          : badge(`Bloqueado · faltam ${approachMissing}`, 'danger'),
      ),
      checklist(
        { items: [discoverSummary, ...r.approach.items.slice(r.discover.items.length)] },
        { resolve: (code) => (code === 'discover_all' ? null : resolve(code)) },
      ),
      h(
        'p',
        { class: 'small muted' },
        r.approach.ready
          ? 'Estratégia completa, voz da agência, opt-out e LIA aprovada em vigor.'
          : 'Abordar exige tudo o que a descoberta exige, mais voz da agência, opt-out e LIA aprovada em vigor.',
      ),
    ),
  );
}

/** Um portão só (Conversas, Aprovações): título, texto e a lista com "Resolver". */
export function gatePanel(gate, { title, readyText, blockedText }) {
  const n = missing(gate);
  return h(
    'div',
    { class: 'ready-col' },
    h(
      'h3',
      {},
      `${title} `,
      gate.ready ? badge('Liberado', 'success') : badge(`Bloqueado · faltam ${n}`, 'danger'),
    ),
    h('p', { class: 'small muted' }, gate.ready ? readyText : blockedText),
    checklist(gate, { resolve: resolveFor(gate) }),
  );
}
