// Monitoramento (A6, ADR-0017 no Prospector): a lista implícita de empresas para olhar de novo e
// o feed de novidades. As regras de prazo, ordem e feed são as do domínio do Prospector
// (js/vendor/dominio.js); aqui só se lê o banco do artefato.
import {
  WATCH_CADENCE_DAYS,
  WATCH_CADENCE_LABELS,
  WATCH_STATE_LABELS,
  buildMonitoringFeed,
  compareWatchItems,
  filterMonitoringFeed,
  watchStatus,
} from '../vendor/dominio.js';
import { store, watch } from '../lib/store.js';
import { activeAnalysis } from './companies.js';
import { activeSuppression } from './relationship.js';

export { WATCH_CADENCE_DAYS, WATCH_CADENCE_LABELS, WATCH_STATE_LABELS, filterMonitoringFeed };

export const MONITORING_FEED_LIMIT = 60;

/**
 * Frequência pelo último veredito (decisão da A6, doc 18): "Vale abordar" pede olhar semanal, como
 * "Abordar agora" no Prospector; "Falta informação" e "Não priorizar agora", mensal ("agora" diz
 * que o momento pode mudar, e é a olhada mensal que percebe isso). Empresa com oportunidade ganha
 * ou em "Não contatar" sai da lista.
 */
export const CADENCE_BY_VERDICT = {
  vale_abordar: 'weekly',
  falta_informacao: 'monthly',
  nao_priorizar: 'monthly',
};

/** Lista de acompanhamento, já na ordem do domínio (vencidas, em andamento, em dia). */
export function watchList(now = new Date()) {
  const won = new Set(
    store.rel.opportunities.filter((o) => o.stage === 'won').map((o) => o.companyId),
  );
  const items = [];
  let left = 0;
  for (const c of store.companies) {
    const cadence = CADENCE_BY_VERDICT[c.lastVerdict];
    if (!c.lastAnalysisAt || !cadence) continue;
    if (won.has(c.id) || activeSuppression(c.id)) {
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
      headline: c.lastHeadline || '',
      cadence,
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
