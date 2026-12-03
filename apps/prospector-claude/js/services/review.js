// Revisão crítica das hipóteses (revisao/v1, doc 19, Parte 7 passo 10). Sob pedido do usuário,
// um Claude que não escreveu as hipóteses tenta derrubá-las; o efeito no dossiê (desfecho,
// principal, decisão, abordagem) sai das regras do domínio (reviewStrategic). A revisão só
// enfraquece. Conta no limite da assinatura, como a investigação.
import { record } from '../lib/audit.js';
import { nowIso, todayLocal } from '../lib/dom.js';
import { canRun, runClaude } from '../lib/engine.js';
import { fitDocument } from '../lib/evidence.js';
import { alignThesis, normalizeReview } from '../lib/strategic.js';
import { bus, dbMessage, store, withRetry } from '../lib/store.js';
import {
  PROMPT_FILE,
  PROMPT_VERSION,
  SCHEMA,
  SYSTEM_PROMPT,
  buildUserPrompt,
} from '../prompts/revisao-v1.js';
import { reviewStrategic } from '../vendor/dominio.js';
import { strategyContext } from './companies.js';

class ReviewError extends Error {}

/** Revisão em andamento (uma por vez, como toda tarefa do motor). */
export const activeReview = { analysisId: null, handle: null };

/** Análise com dossiê estratégico e hipóteses, ainda não revisada com sucesso. */
export function canReview(analysis) {
  return Boolean(
    analysis?.status === 'done' &&
    analysis.result?.strategic?.hypotheses?.length &&
    analysis.review?.status !== 'done',
  );
}

export function startReview(company, analysis) {
  if (!canReview(analysis))
    throw new Error('Esta análise não tem hipóteses para revisar ou já foi revisada.');
  if (!canRun()) throw new Error('O motor não está pronto ou já há uma tarefa em andamento.');
  const path = `empresas/${company.id}/analises/${analysis.id}`;
  const handle = runClaude({
    task: 'revisao',
    label: `revisando as hipóteses de ${company.name}`,
    promptFile: PROMPT_FILE,
    systemPrompt: SYSTEM_PROMPT,
    userPrompt: buildUserPrompt(company, analysis.result),
    schema: SCHEMA,
    // O prompt pede até 6 buscas e 4 páginas; o motor interrompe se passar muito disso.
    budget: { searches: 6, pages: 4 },
    context: { companyId: company.id, analysisId: analysis.id, kind: 'revisao' },
  });
  Object.assign(activeReview, { analysisId: analysis.id, handle });
  bus.emit('analysis');
  record('revisao.iniciada', { actor: 'voce', target: company.name, targetId: company.id });
  handle.promise.then((outcome) => finishReview(company, path, analysis, outcome));
}

export function cancelReview() {
  activeReview.handle?.cancel();
}

async function finishReview(company, path, analysis, outcome) {
  const review = {
    status: outcome.status,
    promptVersion: PROMPT_VERSION,
    finishedAt: nowIso(),
    model: outcome.model || null,
    usage: outcome.usage || null,
    trail: outcome.trail || null,
    error: outcome.error || '',
    notes: '',
    challenges: [],
  };
  let result = null;
  if (outcome.status === 'done') {
    try {
      const r = structuredClone(analysis.result);
      const { challenges, added, notes } = normalizeReview(outcome.output, {
        evidence: r.evidence,
        sources: outcome.sources,
        hypothesisIds: r.strategic.hypotheses.map((h) => h.id),
        today: todayLocal(),
      });
      if (!challenges.length)
        throw new ReviewError('A revisão voltou sem veredito para as hipóteses.');
      r.evidence = [...r.evidence, ...added];
      const before = r.strategic.qualification.decision;
      const principalBefore = r.strategic.principalId ?? null;
      r.strategic = reviewStrategic({
        ...(await strategyContext(company, r)),
        dossier: r.strategic,
        challenges,
      });
      r.thesis = alignThesis(r.thesis, r.strategic, before, principalBefore);
      Object.assign(review, {
        challenges,
        notes,
        decisionBefore: before,
        decisionAfter: r.strategic.qualification.decision,
      });
      result = r;
    } catch (e) {
      console.error(e);
      review.status = 'error';
      // Mensagem fixa: detalhe interno não vai para a tela.
      review.error =
        e instanceof ReviewError
          ? e.message
          : 'A revisão voltou num formato que o app não conseguiu usar. Tente de novo.';
    }
  }
  try {
    // O documento da análise tem limite de tamanho: corta as evidências do fim se precisar.
    const doc = result ? fitDocument({ result, review }) : { review };
    await withRetry(() => store.db.doc(path).update(doc));
    // Só a análise mais recente define o que a lista e o Monitoramento mostram.
    const latest = store.companies.find((c) => c.id === company.id)?.lastAnalysisAt;
    if (result && (!latest || latest === analysis.finishedAt)) {
      await withRetry(() =>
        store.db.doc(`empresas/${company.id}`).update({
          updatedAt: nowIso(),
          lastVerdict: result.thesis.verdict,
          lastDecision: result.strategic.qualification.decision,
          lastHeadline: result.thesis.headline,
        }),
      );
    }
  } catch (e) {
    bus.emit('notice', `A revisão terminou, mas não foi salva: ${dbMessage(e)}`);
  }
  const action =
    review.status === 'done'
      ? 'revisao.concluida'
      : review.status === 'canceled'
        ? 'revisao.cancelada'
        : 'revisao.falhou';
  record(action, {
    actor: review.status === 'done' ? 'claude' : 'sistema',
    target: company.name,
    targetId: company.id,
    summary:
      review.status === 'done'
        ? `${review.challenges.length} hipótese(s) revisada(s)`
        : review.error,
  });
  Object.assign(activeReview, { analysisId: null, handle: null });
  bus.emit('analysis');
}
