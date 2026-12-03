// Evidência tipada (regra 1): o que o Claude devolve é normalizado, cada afirmação é conferida
// contra o que de fato passou na pesquisa (páginas abertas, resultados de busca) e a confiança
// é calculada aqui, nunca aceita do modelo. Funções puras: recebem dados, devolvem dados.
import {
  DIM_LABELS,
  EVENT_LABELS,
  KIND_LABELS,
  LEVELS,
  PROFILES,
  SOLUTIONS,
  TOPICS,
  VERDICTS,
  isBlockedHost,
} from './catalog.js';
import { stripAccents } from '../vendor/dominio.js';
import { hostOf, list, nowIso, oneOf, str, todayLocal, urlKey } from './dom.js';

const clean = (items, max, size) =>
  list(items, max)
    .map((x) => str(x, size))
    .filter(Boolean);

export function normalizeResult(o) {
  if (!o || typeof o !== 'object') return null;
  const c = o.company || {};
  const t = o.thesis || {};
  const dimensions = {};
  for (const key of Object.keys(DIM_LABELS)) {
    const d = t.dimensions?.[key] || {};
    dimensions[key] = {
      level: oneOf(d.level, Object.keys(LEVELS), 'unknown'),
      reason: str(d.reason, 300),
    };
  }
  const solutionIds = [...Object.keys(SOLUTIONS), 'nenhuma'];
  return {
    company: {
      name: str(c.name, 160),
      website: str(c.website, 300),
      city: str(c.city, 120),
      sector: str(c.sector, 160),
      summary: str(c.summary, 900),
      audience: str(c.audience, 500),
      offerings: clean(c.offerings, 12, 160),
      identityCheck: str(c.identityCheck, 500),
    },
    events: list(o.events, 25)
      .map((e) => ({
        date: /^\d{4}-\d{2}(-\d{2})?$/.test(str(e?.date, 10)) ? str(e.date, 10) : '',
        type: oneOf(e?.type, Object.keys(EVENT_LABELS), ''),
        title: str(e?.title, 240),
        summary: str(e?.summary, 600),
        sourceUrl: str(e?.sourceUrl, 500),
        publisher: str(e?.publisher, 120),
        quote: str(e?.quote, 600),
        consequence: str(e?.consequence, 400),
      }))
      .filter((e) => e.title),
    evidence: list(o.evidence, 60)
      .map((e) => ({
        kind: oneOf(e?.kind, Object.keys(KIND_LABELS), 'hypothesis'),
        topic: oneOf(e?.topic, TOPICS, 'outro'),
        statement: str(e?.statement, 600),
        sourceUrl: str(e?.sourceUrl, 500),
        quote: str(e?.quote, 600),
        reasoning: str(e?.reasoning, 500),
      }))
      .filter((e) => e.statement),
    people: list(o.people, 10)
      .map((p) => ({
        name: str(p?.name, 120),
        role: str(p?.role, 160),
        sourceUrl: str(p?.sourceUrl, 500),
      }))
      .filter((p) => p.name || p.role),
    thesis: {
      verdict: oneOf(t.verdict, Object.keys(VERDICTS), 'falta_informacao'),
      headline: str(t.headline, 300),
      profileId: oneOf(t.profileId, Object.keys(PROFILES), 'found-studio'),
      solutionId: oneOf(t.solutionId, solutionIds, 'nenhuma'),
      mainAngle: {
        title: str(t.mainAngle?.title, 200),
        context: str(t.mainAngle?.context, 700),
        problem: str(t.mainAngle?.problem, 500),
      },
      whyNow: str(t.whyNow, 500),
      whoToTalk: str(t.whoToTalk, 300),
      openingTopic: str(t.openingTopic, 400),
      alternatives: list(t.alternatives, 2)
        .map((a) => ({
          title: str(a?.title, 200),
          solutionId: oneOf(a?.solutionId, solutionIds, 'nenhuma'),
          why: str(a?.why, 400),
        }))
        .filter((a) => a.title),
      doNotOffer: clean(t.doNotOffer, 6, 300),
      toConfirm: clean(t.toConfirm, 8, 300),
      dimensions,
    },
    gaps: clean(o.gaps, 12, 300),
    changes: str(o.changes, 600),
  };
}

/** De onde veio a afirmação, segundo o rastro da pesquisa. `sources` = {opened, failed, seen} (Sets de urlKey). */
export function sourceCheck(url, sources) {
  if (!url) return 'none';
  if (isBlockedHost(hostOf(url))) return 'blocked';
  const key = urlKey(url);
  if (sources.opened.has(key)) return 'opened';
  if (sources.failed.has(key)) return 'failed';
  if (sources.seen.has(key)) return 'seen';
  return 'not_seen';
}

export function confidenceOf(kind, check, item) {
  let c;
  if (kind === 'fact') {
    c = check === 'opened' ? 0.9 : check === 'seen' ? 0.55 : 0.3;
    if (!item.quote) c -= 0.15;
  } else if (kind === 'inference') {
    c = item.reasoning ? 0.6 : 0.45;
  } else {
    c = 0.3;
  }
  return Math.round(Math.max(0.1, Math.min(0.95, c)) * 100) / 100;
}

/**
 * Confere o dossiê contra o rastro e aplica as barreiras de coerência:
 * fato sem página aberta vira hipótese; solução de outro perfil é descartada; acontecimento com
 * data futura perde a data e com a data de hoje é marcado para conferir (o modelo às vezes usa
 * a data do pedido quando a fonte não traz data).
 */
export function verify(result, sources, today = todayLocal()) {
  const t = result.thesis;
  const warnings = [];
  result.evidence = result.evidence.map((e) => {
    const check = sourceCheck(e.sourceUrl, sources);
    const confirmed = e.kind !== 'fact' || check === 'opened';
    return {
      ...e,
      check,
      shownKind: confirmed ? e.kind : 'hypothesis',
      unconfirmedFact: !confirmed,
      confidence: confidenceOf(e.kind, check, e),
    };
  });
  let futureDates = 0;
  let todayDates = 0;
  result.events = result.events.map((e) => {
    const event = { ...e, check: sourceCheck(e.sourceUrl, sources) };
    const day = event.date.length === 7 ? `${event.date}-01` : event.date;
    if (event.date && day > today) {
      futureDates += 1;
      event.dateNote = `A data informada (${event.date}) é posterior a hoje e foi retirada.`;
      event.date = '';
    } else if (event.date === today && !event.quote.includes(today)) {
      todayDates += 1;
      event.dateNote = 'A data é a de hoje: confira na fonte se é mesmo a data do acontecimento.';
    }
    return event;
  });
  result.people = result.people.map((p) => ({ ...p, check: sourceCheck(p.sourceUrl, sources) }));
  const solution = SOLUTIONS[t.solutionId];
  if (solution && solution.profile !== t.profileId) {
    warnings.push(
      `A solução indicada é de ${PROFILES[solution.profile]}, outro perfil; ela foi desconsiderada.`,
    );
    t.solutionId = 'nenhuma';
  }
  t.alternatives = t.alternatives.filter(
    (a) => !SOLUTIONS[a.solutionId] || SOLUTIONS[a.solutionId].profile === t.profileId,
  );
  const confirmed =
    result.evidence.filter((e) => e.kind === 'fact' && e.check === 'opened').length +
    result.events.filter((e) => e.check === 'opened').length;
  if (t.verdict === 'vale_abordar' && confirmed === 0) {
    warnings.push(
      'O veredito recomenda abordar, mas nenhuma afirmação tem a página aberta nesta pesquisa. Trate tudo como hipótese até conferir.',
    );
  }
  if (t.verdict === 'vale_abordar' && t.solutionId === 'nenhuma') {
    warnings.push('O veredito recomenda abordar sem apontar uma solução do catálogo.');
  }
  const looseEvents = result.events.filter((e) => e.check !== 'opened').length;
  if (looseEvents)
    warnings.push(`${looseEvents} acontecimento(s) sem a página da fonte aberta nesta pesquisa.`);
  const looseFacts = result.evidence.filter((e) => e.unconfirmedFact).length;
  if (looseFacts)
    warnings.push(
      `${looseFacts} afirmação(ões) apresentada(s) como fato sem a página aberta: aparecem como hipótese.`,
    );
  if (futureDates)
    warnings.push(
      `${futureDates} acontecimento(s) com data posterior a hoje: a data foi retirada.`,
    );
  if (todayDates)
    warnings.push(`${todayDates} acontecimento(s) com a data de hoje: confira a data na fonte.`);
  result.warnings = warnings;
  result.checkedAt = nowIso();
  return result;
}

const comparable = (text) =>
  ` ${stripAccents(String(text || ''))
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()} `;

/** O trecho aparece, letra por letra (sem acento, caixa e pontuação), no texto recebido? */
export function quoteFound(quote, text) {
  const q = comparable(quote).trim();
  return q.length >= 12 && comparable(text).includes(` ${q} `);
}

/** Corta o documento até caber no limite de 256 KiB do armazenamento (com folga). */
export function fitDocument(doc, limit = 230000) {
  const size = () => new Blob([JSON.stringify(doc)]).size;
  while (size() > limit && doc.result?.evidence?.length) doc.result.evidence.pop();
  while (size() > limit && doc.result?.events?.length) doc.result.events.pop();
  return doc;
}
