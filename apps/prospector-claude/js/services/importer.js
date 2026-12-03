// Importação do Prospector antigo (A8, ADR-0022). Lê o arquivo que o script
// scripts/exportar-prospector.mjs gera no computador do usuário (só leitura do Supabase), monta o
// plano (o que entra, o que já está aqui, o que fica de fora e por quê), grava só com o clique e
// confere depois. Nada é sobrescrito: o id antigo vira o id do documento, e o que já existe fica.
//
// Entra: ofertas (com rubrica e modelo de score), ICPs, voz da agência, identificação e opt-out,
// cases, LIA (como rascunho para revisão), empresas, "Não contatar" (também de empresa que não
// veio, pelo site), opt-out de pessoas (só o código de bloqueio, como a pesquisa de pessoas daqui
// grava), oportunidades, histórico de etapas, contatos e respostas registrados ainda no prazo de
// guarda e follow-ups. Bloqueios gravam primeiro. Fica de fora: dossiês (investigue de novo
// com o Claude), Descobrir, Copiloto, pesquisas de pessoas, mensagens em rascunho e aprovações (a
// aprovação trava o conteúdo antigo; aprove de novo aqui) e a caixa de e-mail. Exemplos (DEMO) do
// app antigo não entram.
import { record } from '../lib/audit.js';
import { formatWhen, hostOf, nowIso, str } from '../lib/dom.js';
import { store, dbMessage } from '../lib/store.js';
import {
  ContactPolicyContent,
  IcpContent,
  LiaContent,
  OfferContent,
  ProofAssetInput,
  RubricContent,
  ScoringModelContent,
  VoiceGuideContent,
  icpActivationIssues,
  icpContentIssues,
  offerActivationIssues,
  offerContentIssues,
  personIdentities,
  proofAssetIssues,
  replyOwnText,
  rubricIssues,
  sameContent,
  scoringModelIssues,
} from '../vendor/dominio.js';
import { activeSuppression, activeSuppressionForHost, openOpportunityFor } from './relationship.js';
import { identityHash, normalizeIdentity } from './research.js';

export const EXPORT_FORMAT = 'prospector-exportacao';
const MAX_FILE_BYTES = 40 * 1024 * 1024;
const TABLES = [
  'offers',
  'offer_versions',
  'audit_rubrics',
  'scoring_models',
  'icp_profiles',
  'icp_profile_versions',
  'voice_guides',
  'contact_policies',
  'proof_assets',
  'legal_basis_assessments',
  'companies',
  'suppression_entries',
  'opportunities',
  'opportunity_stage_changes',
  'interactions',
  'tasks',
  'outbound_messages',
  'people',
  'person_suppressions',
];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Colunas que apontam para outra linha: valor que não é UUID invalida a linha. */
const REFERENCES = ['offer_id', 'icp_id', 'company_id', 'opportunity_id', 'message_id'];
const UFS = new Set(
  'AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(' '),
);

/** Grupos na ordem em que são gravados (estratégia antes do que depende dela). */
export const GROUPS = [
  ['ofertas', 'Ofertas (com rubrica e modelo de score)'],
  ['icps', 'ICPs'],
  ['voz', 'Voz da agência'],
  ['optout', 'Identificação e opt-out'],
  ['cases', 'Cases'],
  ['lia', 'LIA (entra como rascunho, para revisar e aprovar aqui)'],
  ['empresas', 'Empresas'],
  ['supressoes', '"Não contatar"'],
  ['pessoas', 'Opt-out de pessoas (entra só o código de bloqueio, sem o nome)'],
  ['oportunidades', 'Oportunidades'],
  ['etapas', 'Histórico de etapas'],
  ['interacoes', 'Contatos, respostas e notas registrados'],
  ['tarefas', 'Follow-ups'],
];
export const ACTION_WORDS = {
  create: 'entra',
  exists: 'já está aqui',
  link: 'junta com o que já está aqui',
  skip: 'fica de fora',
};
const OUT_OF_SCOPE =
  'Não entram: dossiês e investigações (investigue de novo com o Claude), Descobrir, Copiloto, pesquisas de pessoas (só o opt-out delas entra), contatos com prazo de guarda vencido, mensagens em rascunho e aprovações (aprove de novo aqui) e a caixa de e-mail.';
/** Grupos gravados antes de tudo: o bloqueio vale antes de qualquer empresa ou oportunidade. */
const WRITE_FIRST = ['supressoes', 'pessoas'];
export { OUT_OF_SCOPE };

const SIZE_LABELS = { me: 'ME', epp: 'EPP', demais: 'demais portes' };
const CHANNELS = ['email', 'linkedin_manual', 'phone', 'in_person', 'whatsapp_optin', 'other'];
const STAGES = [
  'identified',
  'qualified',
  'approach_ready',
  'contacted',
  'in_conversation',
  'meeting',
  'proposal',
  'negotiation',
  'won',
  'lost',
];

// ---------------------------------------------------------------------------------------------
// Leitura do arquivo
// ---------------------------------------------------------------------------------------------

/** Lê e confere o arquivo exportado. Erro com mensagem em pt-BR quando não serve. */
export async function readExportFile(file) {
  if (!file) throw new Error('Escolha o arquivo exportado.');
  if (file.size > MAX_FILE_BYTES)
    throw new Error('O arquivo passa de 40 MB; não parece a exportação.');
  let data;
  try {
    data = JSON.parse(await file.text());
  } catch {
    throw new Error('O arquivo não é um JSON válido.');
  }
  if (data?.formato !== EXPORT_FORMAT || data?.versao !== 1 || typeof data?.tabelas !== 'object')
    throw new Error(
      'Este arquivo não é uma exportação do Prospector. Gere-o com o comando indicado acima.',
    );
  const tables = {};
  let invalid = 0;
  // O id antigo vira o id do documento (e parte do caminho): só UUID passa, nas referências também.
  const valid = (r) =>
    r &&
    typeof r === 'object' &&
    UUID.test(String(r.id)) &&
    REFERENCES.every((k) => r[k] === undefined || r[k] === null || UUID.test(String(r[k])));
  for (const name of TABLES) {
    const rows = Array.isArray(data.tabelas[name]) ? data.tabelas[name] : [];
    tables[name] = rows.filter(valid);
    invalid += rows.length - tables[name].length;
  }
  // Opt-out de pessoas: o código da identidade (e das variações) é calculado aqui, como a pesquisa
  // de pessoas calcula; o nome não segue adiante.
  const people = [];
  for (const p of tables.people) {
    if (!p.opted_out_at) continue;
    if (p.is_demo) {
      people.push({ id: p.id, demo: true, hashes: [] });
      continue;
    }
    const name = str(p.full_name, 120);
    if (name.length < 3) continue;
    const { identity, variants } = personIdentities({
      name,
      uf: UFS.has(p.uf) ? p.uf : null,
      organization: str(p.organization_name, 160) || null,
      profession: str(p.profession, 120) || null,
    });
    const hashes = [];
    for (const text of [identity, ...variants]) {
      const h = await identityHash(normalizeIdentity(text));
      if (!hashes.includes(h)) hashes.push(h);
    }
    people.push({ id: p.id, demo: false, hashes, optedOutAt: p.opted_out_at });
  }
  const blocks = tables.person_suppressions;
  delete tables.people;
  return {
    fileName: str(file.name, 160),
    generatedAt: typeof data.geradoEm === 'string' ? data.geradoEm : '',
    synthetic: data.synthetic === true,
    tables,
    people,
    personBlocks: {
      identity: blocks.filter((b) => b.kind === 'identity').length,
      contact: blocks.filter((b) => b.kind === 'email' || b.kind === 'phone').length,
    },
    invalid,
  };
}

// ---------------------------------------------------------------------------------------------
// Plano
// ---------------------------------------------------------------------------------------------

const arr = (v) => (Array.isArray(v) ? v : []);
const iso = (v) => {
  const t = v ? Date.parse(v) : NaN;
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
};
const norm = (s) =>
  String(s || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .trim()
    .toLowerCase();

function groupBy(rows, key) {
  const map = new Map();
  for (const r of rows) {
    const k = r[key];
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(r);
  }
  return map;
}
const byVersionDesc = (a, b) => (Number(b.version) || 0) - (Number(a.version) || 0);

/** Conteúdo válido pelo mesmo contrato e pelas mesmas regras das telas; senão o motivo. */
function check(Schema, raw, issuesOf) {
  const parsed = Schema.safeParse(raw);
  if (!parsed.success) return { reason: parsed.error.issues[0]?.message || 'Formato inválido.' };
  const issues = issuesOf ? issuesOf(parsed.data) : [];
  if (issues.length) return { reason: issues.map((i) => i.message).join(' ') };
  return { content: parsed.data };
}

const offerContent = (v) => ({
  name: v.name,
  description: v.description ?? '',
  problems: arr(v.problems),
  needSignals: arr(v.need_signals),
  disqualifiers: arr(v.disqualifiers),
  deliverables: arr(v.deliverables),
  valueProps: arr(v.value_props),
  priceMinCents: v.price_min_cents ?? null,
  priceMaxCents: v.price_max_cents ?? null,
});
const scoringContent = (v) => ({
  weights: {
    fit: v.weight_fit,
    need: v.weight_need,
    signal: v.weight_signal,
    capacity: v.weight_capacity,
    timing: v.weight_timing,
  },
  thresholds: {
    pursuePriority: v.pursue_priority,
    prepareAccessPotential: v.prepare_access_potential,
    discardPotential: v.discard_potential,
    minEvidenceCoverage: v.min_evidence_coverage,
  },
});
const icpContent = (v) => ({
  name: v.name,
  description: v.description ?? '',
  filters: {
    cnaes: arr(v.cnaes),
    ufs: arr(v.ufs),
    municipalities: arr(v.municipalities),
    sizes: arr(v.sizes),
    minAgeYears: v.min_age_years ?? null,
    maxAgeYears: v.max_age_years ?? null,
  },
  exclusions: {
    cnaes: arr(v.excluded_cnaes),
    municipalities: arr(v.excluded_municipalities),
    cnpjRoots: arr(v.excluded_cnpj_roots),
    domains: arr(v.excluded_domains),
  },
});
const voiceContent = (v) => ({
  summary: v.summary,
  principles: arr(v.principles),
  avoid: arr(v.avoid),
  goodExamples: arr(v.good_examples),
  badExamples: arr(v.bad_examples),
});
const policyContent = (v) => ({
  agencyName: v.agency_name,
  privacyContact: v.privacy_contact,
  optOutText: v.opt_out_text,
});
const liaContent = (v) => ({
  purpose: v.purpose,
  legitimateInterest: v.legitimate_interest,
  necessity: v.necessity,
  dataCategories: arr(v.data_categories),
  dataSources: arr(v.data_sources),
  expectations: v.expectations,
  risks: v.risks,
  safeguards: v.safeguards,
  conclusion: v.conclusion,
});

function companyNotes(c) {
  const cnpj = /^[0-9A-Z]{12}[0-9]{2}$/.test(c.cnpj || '')
    ? `${c.cnpj.slice(0, 2)}.${c.cnpj.slice(2, 5)}.${c.cnpj.slice(5, 8)}/${c.cnpj.slice(8, 12)}-${c.cnpj.slice(12)}`
    : '';
  return str(
    [
      'Importada do Prospector antigo.',
      c.legal_name ? `Razão social: ${c.legal_name}.` : '',
      cnpj ? `CNPJ: ${cnpj}.` : '',
      c.cnae_main ? `CNAE principal: ${c.cnae_main}.` : '',
      SIZE_LABELS[c.size_band] ? `Porte: ${SIZE_LABELS[c.size_band]}.` : '',
    ]
      .filter(Boolean)
      .join(' '),
    800,
  );
}

/**
 * Monta o plano a partir do arquivo e do que já está no app. Não grava nada.
 * @returns {{ items: Array, groups: Array, demo: number, writes: number, generatedAt: string }}
 */
export function planImport(data) {
  if (!store.db || !store.strategy.ready || !store.rel.ready || store.state !== 'ready')
    throw new Error('Espere o app terminar de carregar os dados e tente de novo.');
  const t = data.tables;
  // Arquivo sintético (bancada): tudo entra marcado como DEMO (regra 4). Voz, opt-out, LIA e
  // "Não contatar" não têm o campo isDemo no app; neles a marca fica na origem (synthetic: true).
  const synthetic = data.synthetic === true;
  const at = nowIso();
  const from = (id) => ({
    system: 'prospector',
    id,
    at,
    ...(synthetic ? { synthetic: true } : {}),
  });
  const items = [];
  let demo = 0;
  const add = (group, label, action, reason = '', writes = [], note = '') =>
    items.push({ group, label: str(label, 160), action, reason, note, writes });

  // Estratégia -------------------------------------------------------------------------------
  const S = store.strategy;
  const offerMap = new Map();
  const versionsBy = groupBy(t.offer_versions, 'offer_id');
  const rubricsBy = groupBy(t.audit_rubrics, 'offer_id');
  const scoringsBy = groupBy(t.scoring_models, 'offer_id');
  for (const o of t.offers) {
    if (o.is_demo) {
      demo++;
      continue;
    }
    const raw = arr(versionsBy.get(o.id)).sort(byVersionDesc);
    const name = raw[0]?.name || `Oferta ${o.id.slice(0, 8)}`;
    if (S.offers.some((x) => x.id === o.id)) {
      offerMap.set(o.id, o.id);
      add('ofertas', name, 'exists');
      continue;
    }
    const same = S.offers.find((x) => norm(x.current?.content?.name) === norm(name));
    if (same) {
      offerMap.set(o.id, same.id);
      add(
        'ofertas',
        name,
        'link',
        'Já existe uma oferta com esse nome aqui: ICPs, cases e oportunidades vão para ela.',
      );
      continue;
    }
    const valid = (rows, Schema, map, issues, kind) =>
      rows
        .map((v) => ({ v, r: check(Schema, map(v), issues) }))
        .filter((x) => x.r.content)
        .map((x) => ({
          id: x.v.id,
          version: Number(x.v.version) || 1,
          content: x.r.content,
          createdAt: iso(x.v.created_at) || at,
          offerId: o.id,
          kind,
        }));
    const versions = valid(raw, OfferContent, offerContent, offerContentIssues, 'oferta');
    if (!versions.length) {
      const why = raw.length
        ? check(OfferContent, offerContent(raw[0]), offerContentIssues).reason
        : 'sem conteúdo';
      add('ofertas', name, 'skip', `Conteúdo que não passa nas regras de hoje: ${why}`);
      continue;
    }
    const rubrics = valid(
      arr(rubricsBy.get(o.id)).sort(byVersionDesc),
      RubricContent,
      (v) => ({ criteria: v.criteria }),
      rubricIssues,
      'rubrica',
    );
    const scorings = valid(
      arr(scoringsBy.get(o.id)).sort(byVersionDesc),
      ScoringModelContent,
      scoringContent,
      scoringModelIssues,
      'score',
    );
    const clean = (v) => {
      if (!v) return null;
      const rest = { ...v };
      delete rest.kind;
      return rest;
    };
    const current = clean(versions[0]);
    let status = ['draft', 'active', 'archived'].includes(o.status) ? o.status : 'draft';
    let note = '';
    if (status === 'active') {
      const issues = offerActivationIssues({
        current: current.content,
        hasRubric: rubrics.length > 0,
        hasScoringModel: scorings.length > 0,
      });
      if (issues.length) {
        status = 'draft';
        note = `Entra como rascunho: ${issues.map((i) => i.message).join(' ')}`;
      }
    }
    offerMap.set(o.id, o.id);
    add(
      'ofertas',
      versions[0].content.name,
      'create',
      '',
      [
        ...[...versions, ...rubrics, ...scorings].map((v) => ({
          path: `ofertas/${o.id}/versoes/${v.id}`,
          body: v,
        })),
        {
          path: `ofertas/${o.id}`,
          main: true,
          body: {
            status,
            isDemo: synthetic,
            createdAt: iso(o.created_at) || at,
            updatedAt: iso(o.updated_at) || at,
            current,
            rubric: clean(rubrics[0]),
            scoring: clean(scorings[0]),
            importedFrom: from(o.id),
          },
        },
      ],
      note,
    );
  }

  const icpVersionsBy = groupBy(t.icp_profile_versions, 'icp_id');
  for (const p of t.icp_profiles) {
    if (p.is_demo) {
      demo++;
      continue;
    }
    const raw = arr(icpVersionsBy.get(p.id)).sort(byVersionDesc);
    const name = raw[0]?.name || `ICP ${p.id.slice(0, 8)}`;
    if (S.icps.some((x) => x.id === p.id)) {
      add('icps', name, 'exists');
      continue;
    }
    const offerId = offerMap.get(p.offer_id);
    if (!offerId) {
      add('icps', name, 'skip', 'A oferta dele não entrou.');
      continue;
    }
    const versions = raw
      .map((v) => ({ v, r: check(IcpContent, icpContent(v), icpContentIssues) }))
      .filter((x) => x.r.content)
      .map((x) => ({
        id: x.v.id,
        version: Number(x.v.version) || 1,
        content: x.r.content,
        createdAt: iso(x.v.created_at) || at,
        icpId: p.id,
      }));
    if (!versions.length) {
      add('icps', name, 'skip', 'Conteúdo que não passa nas regras de hoje.');
      continue;
    }
    let status = ['draft', 'active', 'archived'].includes(p.status) ? p.status : 'draft';
    let note = '';
    if (status === 'active' && icpActivationIssues(versions[0].content).length) {
      status = 'draft';
      note = 'Entra pausado: precisa de ao menos um CNAE, UF ou município para ficar ativo.';
    }
    add(
      'icps',
      versions[0].content.name,
      'create',
      '',
      [
        ...versions.map((v) => ({ path: `icps/${p.id}/versoes/${v.id}`, body: v })),
        {
          path: `icps/${p.id}`,
          main: true,
          body: {
            offerId,
            status,
            isDemo: synthetic,
            createdAt: iso(p.created_at) || at,
            updatedAt: iso(p.updated_at) || at,
            current: versions[0],
            importedFrom: from(p.id),
          },
        },
      ],
      note,
    );
  }

  const setting = (key) => S.settings.find((d) => d.id === key)?.current || null;
  const settingItem = (key, rows, Schema, map, label) => {
    const v = rows.slice().sort(byVersionDesc)[0];
    if (!v) return;
    const r = check(Schema, map(v));
    const existing = setting(key);
    if (existing && r.content && sameContent(existing.content, r.content)) {
      add(key, label, 'exists');
      return;
    }
    if (existing) {
      add(key, label, 'skip', 'O app já tem a sua; a do Prospector antigo não a substitui.');
      return;
    }
    if (!r.content) {
      add(key, label, 'skip', `Conteúdo que não passa nas regras de hoje: ${r.reason}`);
      return;
    }
    const version = {
      id: v.id,
      version: Number(v.version) || 1,
      content: r.content,
      createdAt: iso(v.created_at) || at,
    };
    add(key, label, 'create', '', [
      { path: `estrategia/${key}/versoes/${v.id}`, body: version },
      {
        path: `estrategia/${key}`,
        main: true,
        body: { current: version, updatedAt: at, importedFrom: from(v.id) },
      },
    ]);
  };
  settingItem('voz', t.voice_guides, VoiceGuideContent, voiceContent, 'Voz da agência');
  settingItem(
    'optout',
    t.contact_policies,
    ContactPolicyContent,
    policyContent,
    'Identificação e opt-out',
  );

  for (const c of t.proof_assets) {
    if (c.is_demo) {
      demo++;
      continue;
    }
    if (S.cases.some((x) => x.id === c.id)) {
      add('cases', c.title, 'exists');
      continue;
    }
    const offerId = c.offer_id ? offerMap.get(c.offer_id) || null : null;
    const r = check(
      ProofAssetInput,
      {
        offerId,
        title: c.title,
        segment: c.segment ?? '',
        summary: c.summary,
        results: c.results ?? '',
        publicOk: c.public_ok === true,
        consentRef: c.consent_ref ?? '',
      },
      proofAssetIssues,
    );
    if (!r.content) {
      add('cases', c.title, 'skip', r.reason);
      continue;
    }
    add(
      'cases',
      c.title,
      'create',
      '',
      [
        {
          path: `cases/${c.id}`,
          main: true,
          body: {
            ...r.content,
            isDemo: synthetic,
            archivedAt: iso(c.archived_at),
            createdAt: iso(c.created_at) || at,
            updatedAt: iso(c.updated_at) || at,
            importedFrom: from(c.id),
          },
        },
      ],
      c.offer_id && !offerId ? 'Entra sem oferta: a dela não entrou.' : '',
    );
  }

  const lia = t.legal_basis_assessments.slice().sort(byVersionDesc)[0];
  if (lia) {
    const label = `LIA v${lia.version} do Prospector antigo`;
    const r = check(LiaContent, liaContent(lia));
    if (S.lias.some((x) => x.id === lia.id)) add('lia', label, 'exists');
    else if (!r.content)
      add('lia', label, 'skip', `Conteúdo que não passa nas regras de hoje: ${r.reason}`);
    else if (S.lias.some((x) => sameContent(x.content, r.content)))
      add('lia', label, 'exists', 'O app já tem uma LIA com o mesmo texto.');
    else {
      const version = Math.max(0, ...S.lias.map((x) => Number(x.version) || 0)) + 1;
      add(
        'lia',
        label,
        'create',
        '',
        [
          {
            path: `lias/${lia.id}`,
            main: true,
            body: {
              version,
              content: r.content,
              createdAt: at,
              approvedAt: null,
              reviewDueOn: null,
              revokedAt: null,
              importedFrom: {
                ...from(lia.id),
                version: Number(lia.version) || null,
                approvedAt: iso(lia.approved_at),
                reviewDueOn: /^\d{4}-\d{2}-\d{2}$/.test(String(lia.review_due_on || ''))
                  ? lia.review_due_on
                  : null,
                revokedAt: iso(lia.revoked_at),
              },
            },
          },
        ],
        'Entra como rascunho: o texto antigo descreve a IA local. Revise riscos e salvaguardas (agora o Claude e o armazenamento no claude.ai) e aprove aqui.',
      );
    }
  }

  // Empresas e "Não contatar" ----------------------------------------------------------------
  const companyMap = new Map();
  const demoCompanies = new Set();
  const byHost = new Map(
    store.companies.filter((c) => c.website).map((c) => [hostOf(c.website), c]),
  );
  for (const c of t.companies) {
    if (c.is_demo) {
      demo++;
      demoCompanies.add(c.id);
      continue;
    }
    const name = str(c.display_name, 120);
    const existing = store.companies.find((x) => x.id === c.id);
    if (existing) {
      companyMap.set(c.id, { id: existing.id, name: existing.name, website: existing.website });
      add('empresas', existing.name, 'exists');
      continue;
    }
    const domain = String(c.primary_domain || '')
      .toLowerCase()
      .replace(/^www\./, '');
    const same = domain ? byHost.get(domain) : null;
    if (same) {
      companyMap.set(c.id, { id: same.id, name: same.name, website: same.website });
      add(
        'empresas',
        name || same.name,
        'link',
        `Já cadastrada aqui com o mesmo site (${same.name}).`,
      );
      continue;
    }
    if (name.length < 2) {
      add('empresas', `Empresa ${c.id.slice(0, 8)}`, 'skip', 'Sem nome.');
      continue;
    }
    const website = domain ? `https://${domain}` : '';
    const body = {
      name,
      website,
      city: str([c.city, c.uf].filter(Boolean).join(' - '), 120),
      notes: companyNotes(c),
      createdAt: iso(c.created_at) || at,
      updatedAt: iso(c.updated_at) || at,
      lastVerdict: '',
      isDemo: synthetic,
      importedFrom: from(c.id),
    };
    companyMap.set(c.id, { id: c.id, name, website });
    if (domain) byHost.set(domain, { id: c.id, name, website });
    add(
      'empresas',
      name,
      'create',
      '',
      [{ path: `empresas/${c.id}`, main: true, body }],
      c.last_investigated_at ? 'O dossiê não vem: investigue de novo com o Claude.' : '',
    );
  }

  const R = store.rel;
  const suppressedHere = new Set();
  const companyRows = new Map(t.companies.map((c) => [c.id, c]));
  const cleanHost = (v) =>
    String(v || '')
      .trim()
      .toLowerCase()
      .replace(/^www\./, '')
      .replace(/\.$/, '');
  for (const s of t.suppression_entries) {
    const company = companyMap.get(s.company_id);
    const row = companyRows.get(s.company_id);
    const domain =
      cleanHost(s.domain) || cleanHost(row?.primary_domain) || hostOf(company?.website);
    const label =
      company?.name ||
      str(row?.display_name, 120) ||
      domain ||
      `Empresa ${String(s.company_id).slice(0, 8)}`;
    if (R.suppressions.some((x) => x.id === s.id)) {
      add('supressoes', label, 'exists');
      continue;
    }
    if (!company && demoCompanies.has(s.company_id)) {
      demo++;
      continue;
    }
    // Empresa que não entrou (sem nome, por exemplo): o bloqueio entra pelo site e vale quando ela
    // for cadastrada aqui. Sem site, não há como conferir depois.
    if (!company && !domain) {
      add(
        'supressoes',
        label,
        'skip',
        'A empresa não entrou e o registro não tem site para bloquear.',
      );
      continue;
    }
    const active = !s.lifted_at;
    const key = company?.id || `site:${domain}`;
    const already =
      (company && activeSuppression(company.id)) ||
      (domain && activeSuppressionForHost(domain)) ||
      suppressedHere.has(key) ||
      (domain && suppressedHere.has(`site:${domain}`));
    if (active && already) {
      add('supressoes', label, 'exists', 'Já está em "Não contatar" aqui.');
      continue;
    }
    if (active) {
      suppressedHere.add(key);
      if (domain) suppressedHere.add(`site:${domain}`);
    }
    add(
      'supressoes',
      label,
      'create',
      '',
      [
        {
          path: `supressoes/${s.id}`,
          main: true,
          body: {
            companyId: company?.id || null,
            companyName: company?.name || label,
            domain: str(domain, 253),
            reason: ['opt_out', 'refused', 'legal_request', 'manual'].includes(s.reason)
              ? s.reason
              : 'manual',
            source: ['reply_rule', 'reply_ai', 'user'].includes(s.source) ? s.source : 'user',
            note: 'Importado do Prospector antigo.',
            createdAt: iso(s.created_at) || at,
            liftedAt: iso(s.lifted_at),
            liftReason: str(s.lift_reason, 300),
            importedFrom: from(s.id),
          },
        },
      ],
      company ? '' : 'A empresa não entrou: o bloqueio fica pelo site.',
    );
  }

  // Opt-out de pessoas: um registro por código (identidade e variações), como a pesquisa grava.
  const suppressedPeople = store.research?.suppressed || new Set();
  const hashesHere = new Set();
  let personCount = 0;
  for (const person of data.people || []) {
    if (person.demo) {
      demo++;
      continue;
    }
    personCount++;
    const label = `Pessoa ${person.id.slice(0, 8)}`;
    const missing = person.hashes.filter((h) => !suppressedPeople.has(h) && !hashesHere.has(h));
    if (!missing.length) {
      add('pessoas', label, 'exists', 'O bloqueio já está aqui.');
      continue;
    }
    missing.forEach((h) => hashesHere.add(h));
    const createdAt = iso(person.optedOutAt) || at;
    add(
      'pessoas',
      label,
      'create',
      '',
      missing.map((h, index) => ({
        path: `supressoes-pessoas/${h}`,
        main: index === 0,
        body: {
          researchId: null,
          kind: 'person',
          reason: 'Opt-out registrado no Prospector antigo.',
          createdAt,
          importedFrom: from(person.id),
        },
      })),
    );
  }
  const blocks = data.personBlocks || { identity: 0, contact: 0 };
  // Os bloqueios do app antigo são códigos com a chave do servidor dele: só os de quem ainda está
  // registrado como opt-out viram código daqui. O resto é contado para o aviso.
  const lostIdentity = Math.max(0, blocks.identity - personCount);
  const lost = [
    lostIdentity
      ? `${lostIdentity} por identidade sem a pessoa registrada (pedido de exclusão, por exemplo)`
      : '',
    blocks.contact ? `${blocks.contact} por e-mail ou telefone` : '',
  ].filter(Boolean);
  const personNote = lost.length
    ? `Bloqueios de pessoas que não vêm para cá: ${lost.join(' e ')}. O app antigo os guarda só como código, que este app não consegue ler. Antes de contatar alguém achado na pesquisa de pessoas, confira no app antigo se a pessoa não pediu para sair.`
    : '';

  // Oportunidades, etapas, contatos e follow-ups ----------------------------------------------
  const now = Date.now();
  const oppMap = new Map();
  const openHere = new Map();
  const interactionsBy = groupBy(t.interactions, 'opportunity_id');
  const stagesBy = groupBy(t.opportunity_stage_changes, 'opportunity_id');
  const messages = new Map(t.outbound_messages.map((m) => [m.id, m]));
  const live = (i) => !i.retention_until || Date.parse(i.retention_until) > now;
  for (const o of t.opportunities) {
    if (o.is_demo) {
      demo++;
      continue;
    }
    const company = companyMap.get(o.company_id);
    const label = company?.name || `Oportunidade ${o.id.slice(0, 8)}`;
    const existing = R.opportunities.find((x) => x.id === o.id);
    if (existing) {
      oppMap.set(o.id, {
        id: o.id,
        companyId: existing.companyId,
        companyName: existing.companyName,
      });
      add('oportunidades', label, 'exists');
      continue;
    }
    if (!company) {
      if (demoCompanies.has(o.company_id)) demo++;
      else add('oportunidades', label, 'skip', 'A empresa não entrou.');
      continue;
    }
    const open = !o.closed_at;
    // Uma aberta por empresa: a segunda junta com a que já está aberta (contatos e follow-ups dela
    // vão para lá; as etapas dela não entram).
    const target = open ? openOpportunityFor(company.id)?.id || openHere.get(company.id) : null;
    if (target) {
      oppMap.set(o.id, { id: target, companyId: company.id, companyName: company.name });
      add(
        'oportunidades',
        label,
        'link',
        'A empresa já tem uma oportunidade aberta aqui: contatos e follow-ups desta vão para ela.',
      );
      continue;
    }
    if (open) openHere.set(company.id, o.id);
    const its = arr(interactionsBy.get(o.id)).filter(live);
    const last = (dir) =>
      its
        .filter((i) => !dir || i.direction === dir)
        .map((i) => iso(i.occurred_at))
        .filter(Boolean)
        .sort()
        .at(-1) || null;
    const stage = STAGES.includes(o.stage) ? o.stage : 'identified';
    const closed = stage === 'won' || stage === 'lost';
    oppMap.set(o.id, { id: o.id, companyId: company.id, companyName: company.name });
    add('oportunidades', label, 'create', '', [
      {
        path: `oportunidades/${o.id}`,
        main: true,
        body: {
          companyId: company.id,
          companyName: company.name,
          stage,
          priority: ['high', 'medium', 'low'].includes(o.priority) ? o.priority : 'medium',
          offerId: o.offer_id ? offerMap.get(o.offer_id) || null : null,
          proposalTitle: '',
          nextAction: str(o.next_action, 300),
          nextActionDueAt: iso(o.next_action_due_at),
          valueEstimateCents: Number.isFinite(o.value_estimate_cents)
            ? o.value_estimate_cents
            : null,
          valueBasis: str(o.value_basis, 300),
          lostReason: str(o.lost_reason, 300),
          lastClassification: null,
          source: ['company', 'discovery', 'copilot'].includes(o.source) ? o.source : 'company',
          closedAt: closed ? iso(o.closed_at) || at : null,
          isDemo: synthetic,
          lastInboundAt: last('inbound'),
          lastOutboundAt: last('outbound'),
          lastInteractionAt: last(null),
          createdAt: iso(o.created_at) || at,
          updatedAt: iso(o.updated_at) || at,
          importedFrom: from(o.id),
        },
      },
    ]);
    const changes = arr(stagesBy.get(o.id));
    const stageRows = changes.length
      ? changes
      : [
          {
            id: `${o.id}-inicio`,
            from_stage: null,
            to_stage: stage,
            note: null,
            created_at: o.created_at,
          },
        ];
    for (const c of stageRows) {
      if (!STAGES.includes(c.to_stage)) continue;
      add('etapas', `${company.name}: ${c.to_stage}`, 'create', '', [
        {
          path: `etapas/${c.id}`,
          main: true,
          body: {
            opportunityId: o.id,
            companyId: company.id,
            from: STAGES.includes(c.from_stage) ? c.from_stage : null,
            to: c.to_stage,
            reason: str(c.note, 300) || 'Importado do Prospector antigo.',
            at: iso(c.created_at) || at,
          },
        },
      ]);
    }
  }

  for (const i of t.interactions) {
    const opp = oppMap.get(i.opportunity_id);
    const label = `${opp?.companyName || 'Empresa'} · ${formatWhen(iso(i.occurred_at)) || 'sem data'}`;
    if (R.interactions.some((x) => x.id === i.id)) {
      add('interacoes', label, 'exists');
      continue;
    }
    if (i.is_demo) {
      demo++;
      continue;
    }
    if (!opp) {
      add('interacoes', label, 'skip', 'A oportunidade não entrou.');
      continue;
    }
    if (!live(i)) {
      add('interacoes', label, 'skip', 'O prazo de guarda venceu (LGPD): não é copiado.');
      continue;
    }
    const direction = ['outbound', 'inbound', 'note'].includes(i.direction) ? i.direction : 'note';
    const m = direction === 'outbound' ? messages.get(i.message_id) : null;
    const text =
      direction === 'outbound'
        ? m?.body || i.summary || '(O texto da mensagem enviada não veio na exportação.)'
        : direction === 'inbound'
          ? i.body || ''
          : [i.summary, i.body].filter(Boolean).join('\n\n');
    const body = String(text).replace(/\r\n/g, '\n').trim().slice(0, 8000);
    if (!body) {
      add('interacoes', label, 'skip', 'Sem texto.');
      continue;
    }
    add('interacoes', label, 'create', '', [
      {
        path: `interacoes/${i.id}`,
        main: true,
        body: {
          opportunityId: opp.id,
          companyId: opp.companyId,
          createdAt: iso(i.created_at) || at,
          isDemo: synthetic,
          direction,
          channel: CHANNELS.includes(i.channel) ? i.channel : 'other',
          occurredAt: iso(i.occurred_at) || iso(i.created_at) || at,
          subject: str(m?.subject, 200),
          body,
          ...(direction === 'inbound'
            ? {
                ownText: replyOwnText(body).slice(0, 6000),
                stopPhrase: null,
                analysis: null,
              }
            : {}),
          messageId: null,
          approvalId: null,
          counterpartRole: str(i.counterpart_role, 120),
          retainUntil: iso(i.retention_until),
          importedFrom: from(i.id),
        },
      },
    ]);
  }

  for (const k of t.tasks) {
    const opp = oppMap.get(k.opportunity_id);
    const label = `${opp?.companyName || 'Empresa'}: ${str(k.title, 80)}`;
    if (R.tasks.some((x) => x.id === k.id)) {
      add('tarefas', label, 'exists');
      continue;
    }
    if (k.is_demo) {
      demo++;
      continue;
    }
    if (!opp) {
      add('tarefas', label, 'skip', 'A oportunidade não entrou.');
      continue;
    }
    const title = str(k.title, 160);
    const status = ['open', 'done', 'cancelled'].includes(k.status) ? k.status : 'open';
    if (title.length < 3 || !iso(k.due_at)) {
      add('tarefas', label, 'skip', 'Sem título ou sem data.');
      continue;
    }
    add('tarefas', label, 'create', '', [
      {
        path: `tarefas/${k.id}`,
        main: true,
        body: {
          opportunityId: opp.id,
          companyId: opp.companyId,
          companyName: opp.companyName,
          kind: ['follow_up', 'meeting', 'proposal', 'research', 'other'].includes(k.kind)
            ? k.kind
            : 'follow_up',
          title,
          notes: str(k.notes, 1000),
          dueAt: iso(k.due_at),
          status,
          cancelReason:
            status === 'cancelled'
              ? ['opt_out', 'user', 'opportunity_closed'].includes(k.cancel_reason)
                ? k.cancel_reason
                : 'user'
              : null,
          createdAt: iso(k.created_at) || at,
          completedAt: status === 'open' ? null : iso(k.completed_at) || at,
          isDemo: synthetic,
          importedFrom: from(k.id),
        },
      },
    ]);
  }

  const groups = GROUPS.map(([key, label]) => {
    const list = items.filter((x) => x.group === key);
    const count = (a) => list.filter((x) => x.action === a).length;
    return {
      key,
      label,
      total: list.length,
      create: count('create'),
      exists: count('exists'),
      link: count('link'),
      skip: count('skip'),
    };
  }).filter((g) => g.total > 0);
  const writes = items
    .filter((x) => x.action === 'create')
    .reduce((n, x) => n + x.writes.length, 0);
  return {
    items,
    groups,
    demo,
    writes,
    generatedAt: data.generatedAt,
    synthetic: data.synthetic,
    invalid: data.invalid || 0,
    personNote,
  };
}

// ---------------------------------------------------------------------------------------------
// Gravação e conferência
// ---------------------------------------------------------------------------------------------

export const activeImport = { running: false, done: 0, total: 0, canceled: false };

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

/** Grava com espera crescente quando o armazenamento pede calma (muitas operações seguidas). */
async function put(path, body) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await store.db.doc(path).set(body);
    } catch (error) {
      const busy = error?.code === 'resource_exhausted' || error?.code === 'unavailable';
      if (!busy || attempt >= 4) throw error;
      await pause(1500 * 2 ** attempt);
    }
  }
}

/**
 * Grava o que o plano marcou para entrar, na ordem dos grupos. Nunca sobrescreve: se o documento
 * principal já existir na hora de gravar, o item fica como "já estava". Depois confere item a item.
 */
export async function applyImport(plan, onProgress = () => {}) {
  if (activeImport.running) throw new Error('A importação já está em andamento.');
  // Bloqueios primeiro: se a gravação parar no meio, o "Não contatar" e o opt-out já valem.
  const creates = plan.items.filter((x) => x.action === 'create');
  const todo = [
    ...creates.filter((x) => WRITE_FIRST.includes(x.group)),
    ...creates.filter((x) => !WRITE_FIRST.includes(x.group)),
  ];
  Object.assign(activeImport, { running: true, done: 0, total: todo.length, canceled: false });
  const result = { written: 0, already: 0, failed: [], canceled: false };
  try {
    for (const item of todo) {
      if (activeImport.canceled) {
        result.canceled = true;
        break;
      }
      const main = item.writes.find((w) => w.main);
      try {
        const snap = main ? await store.db.doc(main.path).get() : null;
        if (snap?.exists) result.already++;
        else {
          // O documento principal por último: só aparece no app com as versões já gravadas.
          for (const w of item.writes.filter((x) => !x.main)) await put(w.path, w.body);
          if (main) await put(main.path, main.body);
          item.written = true;
          result.written++;
        }
      } catch (error) {
        result.failed.push({
          label: item.label,
          code: error?.code || 'erro',
          message: dbMessage(error),
        });
      }
      activeImport.done++;
      onProgress(activeImport.done, activeImport.total);
      await pause(25);
    }
    result.verified = await verifyImport(todo.filter((x) => x.written));
  } finally {
    activeImport.running = false;
  }
  const n = (count, one, many) => `${count} ${count === 1 ? one : many}`;
  const missing = result.verified.missing.length;
  const summary = [
    n(result.written, 'item gravado', 'itens gravados'),
    n(result.verified.found, 'conferido', 'conferidos'),
    result.failed.length ? `${result.failed.length} com falha` : '',
    missing ? n(missing, 'não encontrado na conferência', 'não encontrados na conferência') : '',
    result.already ? n(result.already, 'já estava', 'já estavam') : '',
    result.canceled ? 'interrompida' : '',
  ]
    .filter(Boolean)
    .join(', ');
  record(
    result.failed.length || result.canceled || missing
      ? 'importacao.incompleta'
      : 'importacao.concluida',
    {
      target: 'Prospector antigo',
      summary: `${summary}.`,
    },
  );
  return result;
}

export function cancelImport() {
  if (activeImport.running) activeImport.canceled = true;
}

/** Lê de volta o documento principal de cada item gravado. */
async function verifyImport(items) {
  let found = 0;
  const missing = [];
  for (const item of items) {
    const main = item.writes.find((w) => w.main);
    const snap = await store.db.doc(main.path).get();
    if (snap.exists) found++;
    else missing.push(item.label);
  }
  return { found, missing };
}
