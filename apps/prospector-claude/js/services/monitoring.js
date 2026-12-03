// Monitoramento (A6, ADR-0017 no Prospector): a lista implícita de empresas para olhar de novo e
// o feed de novidades. As regras de prazo, ordem e feed são as do domínio do Prospector
// (js/vendor/dominio.js); aqui só se lê o banco do artefato.
import {
  LOSS_REASON_LABELS,
  WATCH_CADENCE_DAYS,
  WATCH_CADENCE_LABELS,
  WATCH_STATE_LABELS,
  buildMonitoringFeed,
  compareWatchItems,
  filterMonitoringFeed,
  watchCadenceForDecision,
  watchStatus,
} from '../vendor/dominio.js';
import { store, watch } from '../lib/store.js';
import { activeAnalysis } from './companies.js';
import { activeSuppression } from './relationship.js';

export { WATCH_CADENCE_DAYS, WATCH_CADENCE_LABELS, WATCH_STATE_LABELS, filterMonitoringFeed };

export const MONITORING_FEED_LIMIT = 60;

/**
 * Frequência de acompanhamento (Parte 17): com dossiê estratégico (analise/v2), pela decisão de
 * continuidade; nas investigações antigas, pelo veredito, lido como a decisão de mesma frequência
 * ("Vale abordar" como prospectar agora; "Falta informação" e "Não priorizar agora", mensais). A
 * regra é a do domínio (`watchCadenceForDecision`), e a última perda pesa: restrição de
 * comunicação tira da lista, recusa informada deixa no máximo mensal. Empresa com oportunidade
 * ganha ou em "Não contatar" sai da lista; "não prospectar" só volta se for investigada de novo.
 */
const DECISION_BY_VERDICT = {
  vale_abordar: 'prospect_now',
  falta_informacao: 'monitor',
  nao_priorizar: 'low_priority',
};

/** Motivo da perda quando a oportunidade mais recente da empresa terminou perdida. */
function lastLossOf(companyId) {
  const latest = store.rel.opportunities
    .filter((o) => o.companyId === companyId)
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))[0];
  return latest?.stage === 'lost' && latest.lossCode ? latest.lossCode : null;
}

function cadenceOf(c) {
  const decision = c.lastDecision || DECISION_BY_VERDICT[c.lastVerdict];
  if (!decision) return { cadence: null, loss: null };
  const loss = lastLossOf(c.id);
  const cadence = watchCadenceForDecision(decision, loss);
  const plain = watchCadenceForDecision(decision);
  return { cadence, loss: loss && cadence !== plain ? loss : null };
}

/** Lista de acompanhamento, já na ordem do domínio (vencidas, em andamento, em dia). */
export function watchList(now = new Date()) {
  const won = new Set(
    store.rel.opportunities.filter((o) => o.stage === 'won').map((o) => o.companyId),
  );
  const items = [];
  let left = 0;
  for (const c of store.companies) {
    if (!c.lastAnalysisAt) continue;
    const { cadence, loss } = cadenceOf(c);
    if (!cadence || won.has(c.id) || activeSuppression(c.id)) {
      left += 1;
      continue;
    }
    const status = watchStatus({
      lastInvestigatedAt: c.lastAnalysisAt,
      cadence,
      running: activeAnalysis.companyId === c.id,
      now,
    });
    items.push({
      companyId: c.id,
      companyName: c.name || 'Empresa sem nome',
      isDemo: Boolean(c.isDemo),
      verdict: c.lastVerdict,
      decision: c.lastDecision || '',
      headline: c.lastHeadline || '',
      cadence,
      // A última perda mudou a frequência: a tela diz por quê.
      lossNote: loss ? LOSS_REASON_LABELS[loss] || '' : '',
      lastInvestigatedAt: c.lastAnalysisAt,
      priority: null,
      ...status,
    });
  }
  items.sort(compareWatchItems);
  return { items, left, capped: store.companies.length >= 1000 };
}

export const dueCount = (now = new Date()) =>
  watchList(now).items.filter((i) => i.state === 'due').length;

/** Assina as mudanças entre investigações (as 200 mais recentes). */
export function watchChanges(onData, onState) {
  return watch(
    store.db.collection('mudancas').orderBy('finishedAt', 'desc').limit(200),
    onData,
    onState,
  );
}

/**
 * Feed: mudanças entre investigações e empresas novas dos monitoramentos do Descobrir. O que o
 * Claude disse que mudou vai como mais uma linha, com o tipo `model_note`, para a tela marcar.
 */
export function monitoringFeed(changeDocs) {
  const changes = changeDocs.map((d) => ({
    investigationId: d.analysisId || d.id,
    companyId: d.companyId,
    companyName: d.companyName || 'Empresa sem nome',
    isDemo: Boolean(d.isDemo),
    finishedAt: d.finishedAt,
    changes: [
      ...(Array.isArray(d.changes) ? d.changes : []),
      ...(d.note ? [{ kind: 'model_note', text: d.note, claimIds: [] }] : []),
    ],
  }));
  const monitors = new Map(store.monitors.map((m) => [m.id, m]));
  const novelties = store.runs
    .filter((r) => r.monitorId && r.status === 'completed' && r.finishedAt)
    .map((r) => ({
      runId: r.id,
      monitorId: r.monitorId,
      monitorName: monitors.get(r.monitorId)?.name || r.request || 'Monitoramento',
      finishedAt: r.finishedAt,
      newCompanies: r.progress?.newProspects || 0,
      isDemo: Boolean(r.isDemo),
    }));
  return buildMonitoringFeed({ changes, novelties, limit: MONITORING_FEED_LIMIT });
}
