// Dados no banco do artefato no claude.ai (ADR-0022): regra só-dono, documentos de até 256 KiB.
// Coleções: empresas/{id}, empresas/{id}/analises/{id}, config/app, auditoria/{id},
// descobertas/{id}, encontradas/{id}, monitoramentos/{id}; Estratégia e Conformidade (A3):
// ofertas/{id} (+ versoes), icps/{id} (+ versoes), estrategia/{voz|optout} (+ versoes),
// lias/{id}, cases/{id}; Conversas (A4): oportunidades, planos, mensagens, aprovacoes,
// interacoes, tarefas, etapas e supressoes (doc 18 §2); Copiloto (A5): copiloto/{id} (+ mensagens),
// pesquisas/{id} (+ achados), identidades/{hash} e supressoes-pessoas/{hash}.
import { createBus, nowIso } from './dom.js';

export const bus = createBus();

export const store = {
  db: null,
  state: 'loading', // loading | slow | ready | error | missing
  error: '',
  companies: [],
  /** Descobrir (A2): pesquisas, empresas encontradas e monitoramentos. */
  runs: [],
  prospects: [],
  monitors: [],
  discoveryReady: false,
  /** Estratégia e Conformidade (A3): versões atuais e a lista de LIAs. */
  strategy: { offers: [], icps: [], lias: [], cases: [], settings: [], ready: false },
  /** Conversas e aprovações (A4). */
  rel: {
    opportunities: [],
    plans: [],
    messages: [],
    approvals: [],
    interactions: [],
    tasks: [],
    stages: [],
    suppressions: [],
    ready: false,
    error: '',
  },
  /** Copiloto (A5): conversas; as mensagens de cada uma são assinadas pela tela. */
  copilot: { threads: [], ready: false },
  /** Pesquisa de pessoas (A5): pesquisas e o conjunto de opt-outs (hashes). */
  research: { list: [], ready: false, suppressed: new Set(), suppressedFull: false },
  config: { claudePath: '', model: '', effort: '', workdir: '' },
};

export function dbMessage(error) {
  switch (error?.code) {
    case 'quota_exceeded':
      return 'O armazenamento do app no claude.ai está cheio. Exclua análises antigas.';
    case 'resource_exhausted':
      return 'Muitas operações seguidas no armazenamento. Espere um pouco e tente de novo.';
    case 'revoked':
      return 'O acesso ao armazenamento foi encerrado. Feche e abra o app de novo.';
    case 'invalid_argument':
      return 'O armazenamento recusou os dados (grandes demais ou sem permissão).';
    default:
      return 'Não foi possível falar com o armazenamento no claude.ai. Confira a internet.';
  }
}

/** Escreve; em falha passageira tenta mais uma vez, depois de um intervalo aleatório. */
export async function withRetry(write) {
  try {
    return await write();
  } catch (error) {
    if (error?.code !== 'unavailable') throw error;
    await new Promise((r) => setTimeout(r, 600 + Math.random() * 900));
    return write();
  }
}

/**
 * Assina uma consulta uma vez, com aviso de demora em 10 s. Devolve a função de cancelar.
 * `onData(docs, meta)` recebe [{id, ...dados}]; `onState('slow'|'error', mensagem)`.
 */
export function watch(query, onData, onState) {
  let settled = false;
  const timer = setTimeout(() => {
    if (!settled) onState?.('slow', 'O armazenamento está demorando a responder.');
  }, 10000);
  const stop = query.onSnapshot(
    (snap) => {
      if (!snap.metadata.fromCache) {
        settled = true;
        clearTimeout(timer);
      }
      onData(
        snap.docs.map((d) => ({ id: d.id, ...d.data() })),
        snap.metadata,
      );
    },
    (error) => {
      settled = true;
      clearTimeout(timer);
      onState?.('error', dbMessage(error));
    },
  );
  return () => {
    clearTimeout(timer);
    stop();
  };
}

export function initStore(db) {
  store.db = db;
  if (!db) {
    store.state = 'missing';
    bus.emit('companies');
    return;
  }
  watch(
    db.collection('empresas').orderBy('updatedAt', 'desc').limit(1000),
    (docs) => {
      store.companies = docs;
      store.state = 'ready';
      bus.emit('companies');
    },
    (state, message) => {
      store.state = state;
      store.error = message;
      bus.emit('companies');
    },
  );
  // Descobrir: as três listas ficam assinadas enquanto o app está aberto (a agenda dos
  // monitoramentos e o radar dependem delas).
  const loaded = new Set();
  const discovery = [
    ['runs', db.collection('descobertas').orderBy('createdAt', 'desc').limit(200)],
    ['prospects', db.collection('encontradas').orderBy('updatedAt', 'desc').limit(1000)],
    ['monitors', db.collection('monitoramentos').orderBy('createdAt', 'desc').limit(100)],
  ];
  for (const [key, query] of discovery) {
    watch(
      query,
      (docs) => {
        store[key] = docs;
        loaded.add(key);
        store.discoveryReady = loaded.size === discovery.length;
        bus.emit('discovery', key);
      },
      (state, message) => {
        if (state === 'error') bus.emit('notice', message);
      },
    );
  }
  const strategyLoaded = new Set();
  const strategy = [
    ['offers', db.collection('ofertas').orderBy('createdAt', 'desc').limit(200)],
    ['icps', db.collection('icps').orderBy('createdAt', 'desc').limit(300)],
    ['lias', db.collection('lias').orderBy('version', 'desc').limit(100)],
    ['cases', db.collection('cases').orderBy('createdAt', 'desc').limit(300)],
    ['settings', db.collection('estrategia').limit(10)],
  ];
  for (const [key, query] of strategy) {
    watch(
      query,
      (docs) => {
        store.strategy[key] = docs;
        strategyLoaded.add(key);
        store.strategy.ready = strategyLoaded.size === strategy.length;
        bus.emit('strategy', key);
      },
      (state, message) => {
        if (state === 'error') bus.emit('notice', message);
      },
    );
  }
  // Conversas (A4): tudo assinado enquanto o app está aberto (a central, o Hoje e as conferências
  // de supressão e de aprovação leem daqui). O banco devolve no máximo 1000 documentos por
  // consulta: cada lista é a janela dos 1000 mais recentes (KI no doc 18). Se uma lista falhar,
  // Conversas fica bloqueada com o aviso (sem a lista de "Não contatar" nada pode ser aprovado).
  const relLoaded = new Set();
  const rel = [
    ['opportunities', db.collection('oportunidades').orderBy('updatedAt', 'desc').limit(500)],
    ['plans', db.collection('planos').orderBy('createdAt', 'desc').limit(500)],
    ['messages', db.collection('mensagens').orderBy('createdAt', 'desc').limit(1000)],
    ['approvals', db.collection('aprovacoes').orderBy('decidedAt', 'desc').limit(1000)],
    ['interactions', db.collection('interacoes').orderBy('createdAt', 'desc').limit(1000)],
    ['tasks', db.collection('tarefas').orderBy('createdAt', 'desc').limit(1000)],
    ['stages', db.collection('etapas').orderBy('at', 'desc').limit(1000)],
    ['suppressions', db.collection('supressoes').orderBy('createdAt', 'desc').limit(1000)],
  ];
  for (const [key, query] of rel) {
    watch(
      query,
      (docs) => {
        store.rel[key] = docs;
        relLoaded.add(key);
        store.rel.ready = relLoaded.size === rel.length;
        store.rel.error = '';
        bus.emit('relationship', key);
      },
      (state, message) => {
        if (state !== 'error') return;
        store.rel.error = message;
        bus.emit('notice', message);
        bus.emit('relationship', key);
      },
    );
  }
}

export async function loadConfig() {
  if (!store.db) return store.config;
  try {
    const snap = await store.db.doc('config/app').get();
    if (snap.exists) store.config = { ...store.config, ...snap.data() };
  } catch {
    // sem ajustes salvos: valem os padrões
  }
  return store.config;
}

export async function saveConfig(next) {
  store.config = { ...store.config, ...next };
  if (store.db)
    await withRetry(() => store.db.doc('config/app').set({ ...store.config, updatedAt: nowIso() }));
  bus.emit('config');
}

export const companyById = (id) => store.companies.find((c) => c.id === id) || null;
