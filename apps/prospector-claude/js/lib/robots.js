// robots.txt (RFC 9309), cópia das regras de packages/integrations/src/web/robots.ts do Prospector:
// o grupo vale para o token `prospector` (sem diferenciar maiúsculas) ou, na falta dele, para `*`.
// Regra mais longa vence; empate, `allow` vence; `*` e `$` são curingas. Respostas: 2xx = regras;
// 4xx = sem restrições; 5xx, rede ou DNS = tudo proibido. Quem baixa o arquivo é o auxiliar da marca.

export const ROBOTS_PRODUCT_TOKEN = 'prospector';

const MAX_RULES = 2000;
const MAX_PATTERN_CHARS = 512;
const MAX_TOTAL_PATTERN_CHARS = 32 * 1024;
const MAX_PATH_CHARS = 2048;

/** Regras do grupo que vale para o token informado. */
export function parseRobots(text, token = ROBOTS_PRODUCT_TOKEN) {
  const groups = [];
  let current = null;
  let lastWasAgent = false;
  for (const rawLine of String(text || '').split(/\r\n|\r|\n/)) {
    const line = rawLine.replace(/#.*$/, '').trim();
    const match = /^([A-Za-z-]+)\s*:\s*(.*)$/.exec(line);
    if (!match) continue;
    const field = match[1].toLowerCase();
    const value = match[2].trim();
    if (field === 'user-agent') {
      if (!current || !lastWasAgent) {
        current = { agents: [], rules: [] };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (!current) continue;
    if (field === 'allow' || field === 'disallow') {
      if (value === '') continue;
      current.rules.push({ allow: field === 'allow', pattern: value.replace(/\*{2,}/g, '*') });
    }
  }
  const wanted = token.toLowerCase();
  const specific = groups.filter((g) =>
    g.agents.some((agent) => agent === wanted || agent.startsWith(`${wanted}/`)),
  );
  const chosen = specific.length > 0 ? specific : groups.filter((g) => g.agents.includes('*'));
  return chosen.flatMap((g) => g.rules);
}

/** Arquivo grande demais vale como "tudo proibido" (o lado seguro). */
export function withinLimits(rules) {
  if (rules.length > MAX_RULES) return false;
  let total = 0;
  for (const rule of rules) {
    if (rule.pattern.length > MAX_PATTERN_CHARS) return false;
    total += rule.pattern.length;
  }
  return total <= MAX_TOTAL_PATTERN_CHARS;
}

/** `*` = qualquer sequência; `$` no fim = fim do caminho; sem `$`, prefixo. Sem regex. */
export function matchesRule(pattern, path) {
  const glob = pattern.endsWith('$') ? pattern.slice(0, -1) : `${pattern}*`;
  let p = 0;
  let t = 0;
  let star = -1;
  let mark = 0;
  while (t < path.length) {
    if (p < glob.length && glob[p] === '*') {
      star = p;
      p += 1;
      mark = t;
    } else if (p < glob.length && glob[p] === path[t]) {
      p += 1;
      t += 1;
    } else if (star !== -1) {
      p = star + 1;
      mark += 1;
      t = mark;
    } else {
      return false;
    }
  }
  while (p < glob.length && glob[p] === '*') p += 1;
  return p === glob.length;
}

export function robotsPath(url) {
  return `${url.pathname || '/'}${url.search}`;
}

export function isAllowed(rules, path) {
  if (path === '/robots.txt') return true;
  if (path.length > MAX_PATH_CHARS) return false;
  let best = null;
  for (const rule of rules) {
    if (!matchesRule(rule.pattern, path)) continue;
    if (
      !best ||
      rule.pattern.length > best.pattern.length ||
      (rule.pattern.length === best.pattern.length && rule.allow && !best.allow)
    ) {
      best = rule;
    }
  }
  return best ? best.allow : true;
}

/**
 * Decisão a partir da resposta do auxiliar (`{ outcome, status, text }`) para a página pedida:
 * 'allowed' | 'disallowed' | 'unreachable'.
 */
export function robotsDecision(response, pageUrl) {
  const outcome = response?.outcome;
  if (outcome === 'found') {
    const rules = parseRobots(response.text);
    if (!withinLimits(rules)) return 'disallowed';
    return isAllowed(rules, robotsPath(new URL(pageUrl))) ? 'allowed' : 'disallowed';
  }
  if (outcome === 'status') {
    const status = Number(response.status) || 0;
    if (status >= 400 && status < 500) return 'allowed';
    return 'unreachable';
  }
  if (outcome === 'too_large') return 'disallowed';
  return 'unreachable';
}
