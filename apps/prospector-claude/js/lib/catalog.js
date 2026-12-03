// Vocabulário comercial do Prospector, o mesmo de packages/contracts e packages/domain
// (perfis Found Studio e Blummy, acontecimentos, dimensões da tese).

export const EVENT_LABELS = {
  explicit_demand: 'procura declarada',
  funding: 'investimento ou rodada',
  acquisition: 'aquisição',
  merger: 'fusão',
  expansion: 'expansão',
  new_market: 'novo mercado',
  launch: 'lançamento',
  partnership: 'parceria',
  leadership: 'mudança de liderança',
  restructuring: 'reestruturação',
  hiring: 'contratações',
  brand_change: 'mudança de marca',
  award: 'prêmio',
  move: 'mudança de endereço',
  anniversary: 'aniversário',
};

export const DIM_LABELS = {
  strategic_potential: 'Potencial estratégico',
  evidence_quality: 'Qualidade das evidências',
  commercial_fit: 'Compatibilidade comercial',
  timing: 'Momento',
  accessibility: 'Acesso a quem decide',
  execution_viability: 'Viabilidade de execução',
};

export const LEVELS = { high: 'Alto', medium: 'Médio', low: 'Baixo', unknown: 'Indeterminado' };
export const LEVEL_BARS = { high: 3, medium: 2, low: 1, unknown: 0 };

export const VERDICTS = {
  vale_abordar: { label: 'Vale abordar', short: 'Abordar', tone: 'success' },
  falta_informacao: { label: 'Falta informação', short: 'Investigar', tone: 'warning' },
  nao_priorizar: { label: 'Não priorizar agora', short: 'Não priorizar', tone: 'neutral' },
};

export const PROFILES = { 'found-studio': 'Found Studio', blummy: 'Blummy' };

export const SOLUTIONS = {
  'estruturacao-produto-digital': {
    name: 'Estruturação e evolução do produto digital',
    profile: 'found-studio',
  },
  'marca-para-nova-estrutura': {
    name: 'Marca para a nova estrutura da empresa',
    profile: 'found-studio',
  },
  'comunicacao-do-momento': {
    name: 'Comunicação do lançamento ou da expansão',
    profile: 'found-studio',
  },
  'estruturacao-da-operacao': {
    name: 'Estruturação da operação de projetos',
    profile: 'found-studio',
  },
  'ia-na-operacao': { name: 'IA aplicada à operação', profile: 'found-studio' },
  'ajustes-de-site': { name: 'Ajustes de experiência no site', profile: 'found-studio' },
  'blummy-para-clinicas': { name: 'Blummy para clínicas', profile: 'blummy' },
  'blummy-para-profissionais': {
    name: 'Blummy para profissionais independentes',
    profile: 'blummy',
  },
};

export const KIND_LABELS = { fact: 'Fato', inference: 'Inferência', hypothesis: 'Hipótese' };

export const TOPICS = [
  'identidade',
  'acontecimento',
  'produto',
  'publico',
  'marca',
  'comunicacao',
  'site',
  'operacao',
  'pessoas',
  'mercado',
  'outro',
];

export const CHECK_LABELS = {
  opened: 'página aberta nesta pesquisa',
  seen: 'vista só no resultado da busca',
  failed: 'a página não abriu',
  not_seen: 'fonte não aberta nesta pesquisa',
  blocked: 'rede social: só pista',
  none: 'sem fonte',
};

/** Redes sociais: o Claude Code não abre essas páginas (regra 6); o que aparece na busca é pista. */
export const BLOCKED_HOSTS = [
  'linkedin.com',
  'instagram.com',
  'facebook.com',
  'tiktok.com',
  'x.com',
  'twitter.com',
];

export function isBlockedHost(host) {
  return BLOCKED_HOSTS.some((b) => host === b || host.endsWith(`.${b}`));
}
