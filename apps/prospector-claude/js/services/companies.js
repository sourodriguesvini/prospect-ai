// Empresas e investigações. As telas só falam com o banco e com o motor por aqui.
// Caminhos: empresas/{id}, empresas/{id}/analises/{id}.
import { record } from '../lib/audit.js';
import { compareAnalyses } from '../lib/changes.js';
import { newId, nowIso, str } from '../lib/dom.js';
import { fitDocument, normalizeResult, verify } from '../lib/evidence.js';
import { runClaude } from '../lib/engine.js';
import { bus, dbMessage, store, watch, withRetry } from '../lib/store.js';
import {
  PROMPT_FILE,
  PROMPT_VERSION,
  SCHEMA,
  SYSTEM_PROMPT,
  buildUserPrompt,
} from '../prompts/analise-v1.js';

/** Investigação em andamento (uma por vez no app inteiro). */
export const activeAnalysis = { companyId: null, analysisId: null, handle: null };

export function normalizeWebsite(value) {
  let website = str(value, 300);
  if (website && !/^https?:\/\//i.test(website)) website = `https://${website}`;
  return website;
}

export async function saveCompany({ id, name, website, city, notes }) {
  const body = {
    name: str(name, 120),
    website: normalizeWebsite(website),
    city: str(city, 120),
    notes: str(notes, 800),
    updatedAt: nowIso(),
  };
  if (!body.name) throw new Error('Informe o nome da empresa.');
  if (id) {
    await withRetry(() => store.db.doc(`empresas/${id}`).update(body));
    record('empresa.editada', { target: body.name, targetId: id });
    return id;
  }
  const newCompanyId = newId();
  await withRetry(() =>
    store.db
      .doc(`empresas/${newCompanyId}`)
      .set({ ...body, createdAt: nowIso(), lastVerdict: '', isDemo: false }),
  );
  record('empresa.criada', { target: body.name, targetId: newCompanyId });
  return newCompanyId;
}

export async function deleteCompany(company) {
  // Oportunidade, contato registrado e "Não contatar" ficam: o opt-out precisa continuar valendo
  // (regra 7) e o histórico de contato não some com a empresa.
  const tied =
    store.rel.opportunities.some((o) => o.companyId === company.id) ||
    store.rel.suppressions.some((x) => x.companyId === company.id);
  if (tied)
    throw new Error(
      'Esta empresa tem oportunidade ou "Não contatar" registrados e não pode ser excluída: o histórico de contato e o opt-out precisam ficar.',
    );
  // Importado na hora: brand.js já importa este módulo.
  const { activeBrand, deleteCompanyBrands } = await import('./brand.js');
  if (activeBrand.companyId === company.id || activeAnalysis.companyId === company.id)
    throw new Error('Espere a captura da marca ou a investigação desta empresa terminar.');
  const snap = await store.db.collection(`empresas/${company.id}/analises`).get();
  for (const d of snap.docs)
    await withRetry(() => store.db.doc(`empresas/${company.id}/analises/${d.id}`).delete());
  // Auditorias visuais e as imagens delas no computador saem junto.
  const brands = await deleteCompanyBrands(company.id);
  await withRetry(() => store.db.doc(`empresas/${company.id}`).delete());
  record('empresa.excluida', {
    target: company.name,
    targetId: company.id,
    summary: `${snap.docs.length} análise(s) e ${brands} auditoria(s) visual(is) excluída(s) junto; imagens das capturas apagadas do computador.`,
  });
}

export function watchAnalyses(companyId, onData, onState) {
  return watch(
    store.db.collection(`empresas/${companyId}/analises`).orderBy('createdAt', 'desc').limit(30),
    onData,
    onState,
  );
}

/** A última análise concluída de uma empresa (com o dossiê), ou null. */
export async function latestDoneAnalysis(companyId) {
  const snap = await store.db
    .collection(`empresas/${companyId}/analises`)
    .orderBy('createdAt', 'desc')
    .limit(10)
    .get();
  const done = snap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .find((a) => a.status === 'done' && a.result);
  return done || null;
}

/**
 * Começa a investigação de uma empresa. Grava o registro "running", roda o Claude Code e,
 * no fim, grava o dossiê conferido (ou o erro). Devolve o id da análise. Sem `previous`
 * (undefined), busca a última análise concluída, para o Claude comparar e o Monitoramento
 * registrar o que mudou; `null` diz que não há anterior.
 */
export async function startAnalysis(company, previous) {
  if (previous === undefined && company.lastAnalysisAt) {
    try {
      previous = await latestDoneAnalysis(company.id);
    } catch {
      previous = null;
    }
  }
  const analysisId = newId();
  const path = `empresas/${company.id}/analises/${analysisId}`;
  await withRetry(() =>
    store.db.doc(path).set({
      companyId: company.id,
      companyName: company.name,
      status: 'running',
      createdAt: nowIso(),
      promptVersion: PROMPT_VERSION,
      model: store.config.model || 'padrão da conta',
    }),
  );
  const handle = runClaude({
    task: 'analise',
    label: `investigando ${company.name}`,
    promptFile: PROMPT_FILE,
    systemPrompt: SYSTEM_PROMPT,
    userPrompt: buildUserPrompt(company, previous),
    schema: SCHEMA,
    context: { companyId: company.id, analysisId },
  });
  Object.assign(activeAnalysis, { companyId: company.id, analysisId, handle });
  bus.emit('analysis');
  record('analise.iniciada', { actor: 'voce', target: company.name, targetId: company.id });
  handle.promise.then((outcome) =>
    finishAnalysis(company, path, outcome, { analysisId, previous: previous || null }),
  );
  return analysisId;
}

/**
 * Novidade do Monitoramento (mudancas/{id da análise}): o que o sistema achou de diferente entre
 * a análise anterior e esta, mais o que o Claude disse que mudou (marcado como leitura dele).
 */
async function recordChanges(company, analysisId, previous, doc, verified) {
  const changes = compareAnalyses(previous.result, verified);
  const note = str(verified.changes, 600);
  if (!changes.length && !note) return;
  try {
    await withRetry(() =>
      store.db.doc(`mudancas/${analysisId}`).set({
        analysisId,
        previousAnalysisId: previous.id || null,
        companyId: company.id,
        companyName: company.name,
        isDemo: Boolean(company.isDemo),
        finishedAt: doc.finishedAt,
        previousAt: previous.finishedAt || previous.createdAt || null,
        changes,
        note,
      }),
    );
  } catch {
    // o dossiê já foi salvo; a novidade é só um atalho para ele
  }
}

export function cancelAnalysis() {
  activeAnalysis.handle?.cancel();
}

async function finishAnalysis(company, path, outcome, { analysisId, previous }) {
  let result = outcome.output ? normalizeResult(outcome.output) : null;
  let { status, error, errorDetail } = outcome;
  if (status === 'done' && !result) {
    status = 'error';
    error = 'O Claude Code devolveu um resultado fora do formato. Tente de novo.';
  }
  const verified = status === 'done' ? verify(result, outcome.sources) : null;
  const doc = fitDocument({
    status,
    finishedAt: nowIso(),
    error,
    errorDetail,
    result: verified,
    model: outcome.model,
    usage: outcome.usage,
    trail: outcome.trail,
  });
  try {
    await withRetry(() => store.db.doc(path).update(doc));
    if (status === 'done') {
      await withRetry(() =>
        store.db.doc(`empresas/${company.id}`).update({
          updatedAt: nowIso(),
          lastAnalysisAt: doc.finishedAt,
          lastVerdict: verified.thesis.verdict,
          lastHeadline: verified.thesis.headline,
          sector: verified.company.sector || company.sector || '',
        }),
      );
      if (previous?.result) await recordChanges(company, analysisId, previous, doc, verified);
    }
  } catch (e) {
    bus.emit('notice', `O dossiê ficou pronto, mas não foi salvo: ${dbMessage(e)}`);
  }
  const action =
    status === 'done'
      ? 'analise.concluida'
      : status === 'canceled'
        ? 'analise.cancelada'
        : 'analise.falhou';
  record(action, {
    actor: status === 'done' ? 'claude' : 'sistema',
    target: company.name,
    targetId: company.id,
    summary: status === 'done' ? verified.thesis.headline : error,
  });
  Object.assign(activeAnalysis, { companyId: null, analysisId: null, handle: null });
  bus.emit('analysis');
}
