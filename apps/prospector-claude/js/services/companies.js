// Empresas e investigações. As telas só falam com o banco e com o motor por aqui.
// Caminhos: empresas/{id}, empresas/{id}/analises/{id}.
import { record } from '../lib/audit.js';
import { compareAnalyses } from '../lib/changes.js';
import { hostOf, newId, nowIso, str, todayLocal } from '../lib/dom.js';
import { fitDocument, normalizeResult, verify } from '../lib/evidence.js';
import { runClaude } from '../lib/engine.js';
import {
  alignThesis,
  demandEventsOf,
  evidenceIdMap,
  finishStrategic,
  normalizeStrategicDraft,
  standingsOf,
} from '../lib/strategic.js';
import { bus, dbMessage, store, watch, withRetry } from '../lib/store.js';
import {
  PROMPT_FILE,
  PROMPT_VERSION,
  SCHEMA,
  SYSTEM_PROMPT,
  buildUserPrompt,
} from '../prompts/analise-v2.js';
import { COMMERCIAL_PROFILES, hostCategory, strategicCatalog } from '../vendor/dominio.js';
import { snapshot } from './strategy.js';

/** Etapas em que já houve conversa com a empresa (relação anterior para o estilo da abordagem). */
const CONVERSATION_STAGES = ['in_conversation', 'meeting', 'proposal', 'negotiation', 'won'];

/**
 * Catálogo estratégico (Parte 8): soluções do perfil e ofertas ativas da Estratégia. Sem perfil,
 * o de todos os perfis (para o pedido); com perfil, só o dele (perfis não se misturam).
 */
export function strategicCatalogFor(profileId = null) {
  const offers = snapshot().offers;
  const profiles = COMMERCIAL_PROFILES.filter((p) => !profileId || p.id === profileId);
  const entries = new Map();
  for (const profile of profiles) {
    for (const entry of strategicCatalog({ profile, offers })) {
      if (!entries.has(entry.id))
        entries.set(entry.id, {
          ...entry,
          profileName: entry.source === 'profile' ? profile.name : '',
        });
    }
  }
  return [...entries.values()];
}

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
  let handle;
  try {
    handle = runClaude({
      task: 'analise',
      label: `investigando ${company.name}`,
      promptFile: PROMPT_FILE,
      systemPrompt: SYSTEM_PROMPT,
      userPrompt: buildUserPrompt(company, previous, strategicCatalogFor()),
      schema: SCHEMA,
      context: { companyId: company.id, analysisId },
    });
  } catch (e) {
    // O motor recusou antes de começar (linha de comando longa demais, motor ocupado): a análise
    // não pode ficar "em andamento" para sempre.
    await withRetry(() =>
      store.db.doc(path).update({
        status: 'error',
        finishedAt: nowIso(),
        error: 'O Claude Code não começou a investigação. Tente de novo.',
      }),
    ).catch(() => {});
    throw e;
  }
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

/**
 * Critério absoluto de contato que a investigação leu (opt-out, restrição legal). O "Não contatar"
 * já cadastrado vem do sistema e não entra: ele mesmo segura o contato.
 */
function contactHoldFrom(dossier, analysisId, at) {
  const hit = dossier?.qualification.eliminatory.find(
    (h) => h.source === 'analysis' && (h.rule === 'opt_out' || h.rule === 'legal_restriction'),
  );
  return hit
    ? { rule: hit.rule, detail: str(hit.detail, 300), analysisId, at, dismissedAt: null }
    : null;
}

export function cancelAnalysis() {
  activeAnalysis.handle?.cancel();
}

/** Dossiê estratégico (analise/v2): regras do domínio sobre o que o Claude propôs. */
/**
 * O que as regras do dossiê estratégico precisam além do que o Claude escreveu: evidências
 * conferidas, catálogo do perfil, acontecimentos, "Não contatar" e relação anterior. Serve à
 * análise e à revisão adversarial, para as duas usarem exatamente as mesmas entradas.
 */
export async function strategyContext(company, verified) {
  // Import dinâmico: relationship.js depende (por brand.js) deste módulo.
  const { activeSuppression } = await import('./relationship.js');
  const suppression = activeSuppression(company.id);
  const priorRelationship = store.rel.opportunities.some(
    (o) => o.companyId === company.id && CONVERSATION_STAGES.includes(o.stage),
  );
  return {
    standings: standingsOf(verified.evidence, verified.company.website || company.website),
    catalog: strategicCatalogFor(verified.thesis.profileId),
    events: demandEventsOf(verified.events),
    systemHits: suppression
      ? [
          {
            rule: 'opt_out',
            detail: 'Há "Não contatar" ativo para esta empresa.',
            source: 'system',
          },
        ]
      : [],
    priorRelationship,
    companyCity: verified.company.city || company.city || null,
    today: todayLocal(),
    now: nowIso(),
  };
}

/** Hosts das páginas que a pesquisa abriu ou viu nos resultados (rastro do motor). */
function traceHosts(sources) {
  const keys = [...(sources?.opened || []), ...(sources?.seen || [])];
  return new Set(keys.map((k) => hostOf(`https://${k}`)).filter(Boolean));
}

async function withStrategy(company, verified, rawStrategic, refMap, sources) {
  const draft = normalizeStrategicDraft(rawStrategic, refMap);
  const proposed = draft.qualification.decision;
  const dossier = finishStrategic(draft, await strategyContext(company, verified));
  // Site de concorrente só fica quando a pesquisa passou por ele (aberto ou visto na busca) e
  // quando é site da empresa, não guia, rede social, notícia ou marketplace.
  const hosts = traceHosts(sources);
  const ownSite = (url) => {
    const host = hostOf(url);
    return !!host && hosts.has(host) && hostCategory(host) === null;
  };
  dossier.competitors = dossier.competitors.map((c) =>
    c.website && !ownSite(c.website) ? { ...c, website: '' } : c,
  );
  verified.strategic = dossier;
  verified.thesis = alignThesis(verified.thesis, dossier, proposed, draft.principalId ?? null);
  if (verified.thesis.verdict === 'vale_abordar' && verified.thesis.solutionId === 'nenhuma')
    verified.warnings.push('A decisão é prospectar, mas a tese não aponta solução do perfil.');
  return verified;
}

async function finishAnalysis(company, path, outcome, { analysisId, previous }) {
  let result = outcome.output ? normalizeResult(outcome.output) : null;
  let { status, error, errorDetail } = outcome;
  if (status === 'done' && !result) {
    status = 'error';
    error = 'O Claude Code devolveu um resultado fora do formato. Tente de novo.';
  }
  let verified = null;
  if (status === 'done') {
    // Ids das evidências (E1…) pela posição, para as conclusões estratégicas citarem.
    const { ids, map, published } = evidenceIdMap(outcome.output.evidence);
    result.evidence.forEach((e, i) => {
      e.id = ids[i];
      e.published = published[i];
    });
    verified = verify(result, outcome.sources);
    // Sem a parte estratégica não se monta dossiê com valores padrão: fica só a tese.
    const raw = outcome.output.strategic;
    if (!raw || typeof raw !== 'object') {
      verified.warnings.push(
        'A análise veio sem o dossiê estratégico; o dossiê mostra só a tese e as evidências.',
      );
    } else {
      try {
        verified = await withStrategy(company, verified, raw, map, outcome.sources);
      } catch (e) {
        console.error(e);
        verified.warnings.push(
          'A conferência estratégica falhou; o dossiê mostra só a tese e as evidências.',
        );
      }
    }
  }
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
      const current = store.companies.find((c) => c.id === company.id) || company;
      const hold = contactHoldFrom(verified.strategic, analysisId, doc.finishedAt);
      await withRetry(() =>
        store.db.doc(`empresas/${company.id}`).update({
          updatedAt: nowIso(),
          lastAnalysisAt: doc.finishedAt,
          lastVerdict: verified.thesis.verdict,
          // Decisão do dossiê estratégico (analise/v2). Uma análise sem o dossiê não apaga um
          // "não prospectar" anterior: só uma investigação completa muda essa decisão.
          lastDecision:
            verified.strategic?.qualification.decision ||
            (current.lastDecision === 'do_not_prospect' ? 'do_not_prospect' : ''),
          // Restrição de contato achada (opt-out, restrição legal); sem dossiê, fica a anterior.
          contactHold: verified.strategic ? hold : current.contactHold || null,
          lastHeadline: verified.thesis.headline,
          sector: verified.company.sector || company.sector || '',
        }),
      );
      if (hold) {
        const { holdContact } = await import('./relationship.js');
        await holdContact(company.id).catch((e) => console.error(e));
      }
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
