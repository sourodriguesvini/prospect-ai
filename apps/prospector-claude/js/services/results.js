// Resultados (A6, F13 no Prospector): o funil de prospecção e o consumo do mês, só com dados reais.
// As contas do funil são as do domínio do Prospector (buildFunnel, tallyDistinct); aqui só se
// escolhe, para cada etapa, de onde vem a data no banco do artefato.
import {
  FUNNEL_MIN_SAMPLE,
  FUNNEL_STAGE_HINTS,
  FUNNEL_STAGE_LABELS,
  approachLearningOf,
  buildFunnel,
  tallyDistinct,
} from '../vendor/dominio.js';
import { store, watch } from '../lib/store.js';

export { FUNNEL_MIN_SAMPLE, FUNNEL_STAGE_HINTS, FUNNEL_STAGE_LABELS };

export const PERIOD_LABELS = { month: 'Este mês', all: 'Desde o início' };

/** O que o Claude Code fez, por tipo de tarefa (consumo/{id}.task). */
export const TASK_LABELS = {
  analise: 'Investigações de empresa',
  descoberta: 'Pesquisas do Descobrir',
  copiloto: 'Perguntas ao Copiloto',
  'pesquisa-pessoas': 'Lotes da pesquisa de pessoas',
  abordagem: 'Abordagens preparadas',
  mensagem: 'Mensagens escritas',
  resposta: 'Respostas lidas',
};

/** Início do mês no horário deste computador. */
export function monthStart(now = new Date()) {
  return new Date(now.getFullYear(), now.getMonth(), 1);
}

const READ_LIMITS = { companies: 1000, prospects: 1000, plans: 500, interactions: 1000, opps: 500 };

/** Funil do período: empresas distintas em cada etapa, pela data da própria etapa. */
export function funnel(period, now = new Date()) {
  const start = monthStart(now).getTime();
  const within = (iso) => {
    if (!iso) return false;
    if (period === 'all') return true;
    const t = Date.parse(iso);
    return !Number.isNaN(t) && t >= start;
  };
  const demoCompany = new Set(store.companies.filter((c) => c.isDemo).map((c) => c.id));
  const row = (companyId, isDemo) => ({ companyId, isDemo: Boolean(isDemo) });
  const companiesCapped = store.companies.length >= READ_LIMITS.companies;
  const interactionsCapped = store.rel.interactions.length >= READ_LIMITS.interactions;
  const interactions = (direction) =>
    store.rel.interactions
      .filter((i) => i.direction === direction && i.companyId && within(i.occurredAt))
      .map((i) => row(i.companyId, i.isDemo || demoCompany.has(i.companyId)));
  const tallies = {
    found: tallyDistinct(
      store.prospects.filter((p) => within(p.firstSeenAt)).map((p) => row(p.id, p.isDemo)),
      store.prospects.length >= READ_LIMITS.prospects,
    ),
    saved: tallyDistinct(
      store.companies.filter((c) => within(c.createdAt)).map((c) => row(c.id, c.isDemo)),
      companiesCapped,
    ),
    investigated: tallyDistinct(
      store.companies.filter((c) => within(c.lastAnalysisAt)).map((c) => row(c.id, c.isDemo)),
      companiesCapped,
    ),
    approached: tallyDistinct(
      store.rel.plans
        .filter((p) => p.companyId && within(p.createdAt))
        .map((p) => row(p.companyId, p.isDemo || demoCompany.has(p.companyId))),
      store.rel.plans.length >= READ_LIMITS.plans,
    ),
    contacted: tallyDistinct(interactions('outbound'), interactionsCapped),
    replied: tallyDistinct(interactions('inbound'), interactionsCapped),
    won: tallyDistinct(
      store.rel.opportunities
        .filter((o) => o.stage === 'won' && o.companyId && within(o.closedAt))
        .map((o) => row(o.companyId, o.isDemo || demoCompany.has(o.companyId))),
      store.rel.opportunities.length >= READ_LIMITS.opps,
    ),
  };
  return buildFunnel(tallies);
}

/** Assina o registro de consumo (os 1000 mais recentes). */
export function watchUsage(onData, onState) {
  return watch(store.db.collection('consumo').orderBy('at', 'desc').limit(1000), onData, onState);
}

/**
 * Soma do mês por tipo de tarefa. O valor em dólar é o que o Claude Code informa como custo
 * equivalente na API; pela assinatura não é cobrado. Tarefa sem valor informado não entra na soma
 * (e a tela diz quantas foram).
 */
export function monthUsage(docs, now = new Date()) {
  const start = monthStart(now).getTime();
  const month = docs.filter((d) => Date.parse(d.at) >= start);
  const byTask = new Map();
  const total = { runs: 0, done: 0, durationMs: 0, costUsd: 0, withoutCost: 0, searches: 0 };
  for (const d of month) {
    const key = TASK_LABELS[d.task] ? d.task : 'outra';
    const t = byTask.get(key) || {
      task: key,
      label: TASK_LABELS[key] || 'Outras tarefas',
      runs: 0,
      done: 0,
      durationMs: 0,
      costUsd: 0,
      withoutCost: 0,
      searches: 0,
    };
    for (const acc of [t, total]) {
      acc.runs += 1;
      if (d.status === 'done') acc.done += 1;
      acc.durationMs += Number(d.durationMs) || 0;
      if (typeof d.costUsd === 'number') acc.costUsd += d.costUsd;
      else acc.withoutCost += 1;
      acc.searches += Number(d.searches) || 0;
    }
    byTask.set(key, t);
  }
  return {
    since: new Date(start).toISOString(),
    rows: [...byTask.values()].sort((a, b) => b.runs - a.runs),
    total,
    // Leitura parou no teto e o mês inteiro pode não ter vindo.
    capped: docs.length >= 1000 && month.length === docs.length,
  };
}

// ---------------------------------------------------------------------------------------------
// Aprendizado das abordagens (doc 19, Partes 15 e 16)
// ---------------------------------------------------------------------------------------------

/**
 * Por tipo de abordagem (a estratégia em vigor de cada oportunidade): contato feito, resposta e
 * resposta positiva; as perdas pelo grupo do motivo, sem misturar silêncio com recusa; e a
 * comparação entre os dois tipos com mais contatos, sem vencedor com pouca amostra. As contas são
 * as do domínio (`approachLearningOf`); aqui só se escolhem os dados reais (sem DEMO). É leitura
 * observacional: as abordagens não foram sorteadas.
 */
export function approachLearning() {
  return approachLearningOf({
    opportunities: store.rel.opportunities.filter((o) => !o.isDemo),
    plans: store.rel.plans
      .filter((p) => p.status !== 'discarded' && !p.isDemo)
      .map((p) => ({
        opportunityId: p.opportunityId,
        createdAt: String(p.createdAt || ''),
        strategic: p.content?.strategic || null,
      })),
    interactions: store.rel.interactions.map((i) => ({
      opportunityId: i.opportunityId,
      direction: i.direction,
      classification: i.analysis?.classification || null,
    })),
  });
}
