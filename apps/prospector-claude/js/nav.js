// Menu lateral, paleta de comandos e atalhos leem daqui, para nunca divergirem (como no
// Prospector, apps/web/src/lib/navigation.ts). Rotas por âncora simples (#nome).

/** `slice`: fatia do plano que entrega a tela; null = disponível neste app. */
export const NAV_GROUPS = [
  {
    id: 'fluxo',
    label: 'Prospecção',
    items: [
      { route: 'hoje', label: 'Hoje', icon: 'today', shortcut: 'h', slice: null },
      { route: 'descobrir', label: 'Descobrir', icon: 'compass', shortcut: 'd', slice: null },
      { route: 'empresas', label: 'Empresas', icon: 'building', shortcut: 'e', slice: null },
      { route: 'conversas', label: 'Conversas', icon: 'chat', shortcut: 'c', slice: null },
    ],
  },
  {
    id: 'apoio',
    label: 'Apoio',
    items: [
      { route: 'copiloto', label: 'Copiloto', icon: 'sparkle', shortcut: 'i', slice: null },
      { route: 'resultados', label: 'Resultados', icon: 'chart', shortcut: 'r', slice: null },
    ],
  },
  {
    id: 'sistema',
    label: 'Sistema',
    items: [
      {
        route: 'configuracoes',
        label: 'Configurações',
        icon: 'settings',
        shortcut: 's',
        slice: null,
        children: [
          { route: 'motor', label: 'Motor (Claude Code)', icon: 'sparkle', slice: null },
          { route: 'estrategia', label: 'Estratégia', icon: 'target', slice: null },
          { route: 'conformidade', label: 'Conformidade', icon: 'shield', slice: null },
          { route: 'email', label: 'E-mail', icon: 'mail', slice: null },
          { route: 'historico', label: 'Histórico de ações', icon: 'scroll', slice: null },
          {
            route: 'importar',
            label: 'Importar do Prospector antigo',
            icon: 'inbox',
            slice: null,
          },
        ],
      },
    ],
  },
];

/** Telas fora do menu e o item que fica destacado nelas. */
const PARENTS = {
  aprovacoes: 'conversas',
  'conversas-andamento': 'conversas',
  'conversas-funil': 'conversas',
  oportunidade: 'conversas',
  abordagem: 'empresas',
  monitoramento: 'empresas',
  empresa: 'empresas',
  pesquisa: 'descobrir',
  encontrada: 'descobrir',
  'descobrir-empresas': 'descobrir',
  'descobrir-monitoramentos': 'descobrir',
  'oferta-nova': 'estrategia',
  oferta: 'estrategia',
  'oferta-editar': 'estrategia',
  rubrica: 'estrategia',
  score: 'estrategia',
  'icp-novo': 'estrategia',
  icp: 'estrategia',
  voz: 'estrategia',
  cases: 'estrategia',
  'case-novo': 'estrategia',
  case: 'estrategia',
  lia: 'conformidade',
  optout: 'conformidade',
  pessoas: 'copiloto',
};

/** Título da aba nas telas fora do menu. */
export const PAGE_TITLES = {
  aprovacoes: 'Aprovações',
  'conversas-andamento': 'Em andamento',
  'conversas-funil': 'Funil',
  oportunidade: 'Oportunidade',
  abordagem: 'Preparar abordagem',
  monitoramento: 'Monitoramento',
  empresa: 'Empresa',
  pesquisa: 'Pesquisa',
  encontrada: 'Empresa encontrada',
  'descobrir-empresas': 'Empresas encontradas',
  'descobrir-monitoramentos': 'Monitoramentos',
  'oferta-nova': 'Nova oferta',
  oferta: 'Oferta',
  'oferta-editar': 'Editar oferta',
  rubrica: 'Rubrica',
  score: 'Modelo de score',
  'icp-novo': 'Novo ICP',
  icp: 'ICP',
  voz: 'Voz da agência',
  cases: 'Cases',
  'case-novo': 'Novo case',
  case: 'Case',
  lia: 'LIA',
  optout: 'Identificação e opt-out',
  pessoas: 'Pesquisas de pessoas',
};

export function allItems() {
  const items = [];
  for (const group of NAV_GROUPS) {
    for (const item of group.items) {
      items.push(item);
      for (const child of item.children || []) items.push({ ...child, parent: item.route });
    }
  }
  return items;
}

export function findItem(route) {
  return allItems().find((i) => i.route === route) || null;
}

/** Item destacado e item cujo submenu fica aberto, para a rota atual. */
export function activeFor(routeName) {
  const name = PARENTS[routeName] || routeName;
  const item = findItem(name);
  return {
    active: item?.route || null,
    section: item?.parent || (item?.children ? item.route : null),
  };
}

export const SHORTCUTS = new Map(
  allItems()
    .filter((i) => i.shortcut)
    .map((i) => [i.shortcut, i.route]),
);

/** Telas com id na âncora: #empresa-<uuid> vira { name: 'empresa', param: '<uuid>' }. */
const PARAM_ROUTES = [
  'copiloto',
  'pessoas',
  'oferta-editar',
  'oportunidade',
  'abordagem',
  'icp-novo',
  'empresa',
  'analise',
  'pesquisa',
  'encontrada',
  'oferta',
  'rubrica',
  'score',
  'icp',
  'case',
];
const PARAM_RE = new RegExp(`^(${PARAM_ROUTES.join('|')})-([0-9a-f-]{36})$`, 'i');

export function parseHash(hash = location.hash) {
  const raw = decodeURIComponent(String(hash).replace(/^#/, ''));
  const m = PARAM_RE.exec(raw);
  if (m) return { name: m[1].toLowerCase(), param: m[2].toLowerCase() };
  const name = /^[a-z][a-z0-9-]*$/.test(raw) ? raw : 'hoje';
  return { name: findItem(name) || PARENTS[name] ? name : 'hoje', param: null };
}

export const hrefFor = (name, param) => `#${param ? `${name}-${param}` : name}`;
