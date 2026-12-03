// Exporta do Prospector antigo (Supabase) o que o app com o Claude Code importa (A8, ADR-0022):
// estratégia, empresas, "Não contatar", opt-out de pessoas, oportunidades, histórico de contato
// ainda no prazo de guarda e follow-ups.
// Só LÊ o banco (select); não muda nada lá. Rode na raiz do repositório, no seu computador:
//
//   node apps/prospector-claude/scripts/exportar-prospector.mjs
//   node apps/prospector-claude/scripts/exportar-prospector.mjs "D:\pasta\de\saida"
//
// A URL e a chave secreta vêm de apps/web/.env.local (as mesmas do app antigo) e nunca são
// impressas nem gravadas no arquivo. O arquivo sai na pasta Downloads (ou na pasta informada) e tem
// dados de empresas e o texto de mensagens trocadas: importe no app e apague o arquivo depois.
import { existsSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const envFile = join(root, 'apps', 'web', '.env.local');
if (!existsSync(envFile)) {
  console.error('Não achei apps/web/.env.local. Rode na raiz do repositório do Prospector.');
  process.exit(1);
}
process.loadEnvFile(envFile);
const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SECRET_KEY;
if (!url || !key) {
  console.error('O .env.local do app antigo não tem SUPABASE_URL e SUPABASE_SECRET_KEY.');
  process.exit(1);
}

// O cliente do Supabase já instalado para o app antigo (packages/db).
const require = createRequire(join(root, 'packages', 'db', 'package.json'));
const { createClient } = require('@supabase/supabase-js');
const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

// Tabela → colunas. A análise de IA das respostas fica de fora (o app novo analisa de novo).
const TABLES = {
  offers: 'id, status, is_demo, created_at, updated_at',
  offer_versions:
    'id, offer_id, version, name, description, problems, need_signals, disqualifiers, deliverables, value_props, price_min_cents, price_max_cents, created_at',
  audit_rubrics: 'id, offer_id, version, criteria, created_at',
  scoring_models:
    'id, offer_id, version, weight_fit, weight_need, weight_signal, weight_capacity, weight_timing, pursue_priority, prepare_access_potential, discard_potential, min_evidence_coverage, created_at',
  icp_profiles: 'id, offer_id, status, is_demo, created_at, updated_at',
  icp_profile_versions:
    'id, icp_id, version, name, description, cnaes, ufs, municipalities, sizes, min_age_years, max_age_years, excluded_cnaes, excluded_municipalities, excluded_cnpj_roots, excluded_domains, created_at',
  voice_guides: 'id, version, summary, principles, avoid, good_examples, bad_examples, created_at',
  contact_policies: 'id, version, agency_name, privacy_contact, opt_out_text, created_at',
  proof_assets:
    'id, offer_id, title, segment, summary, results, public_ok, consent_ref, is_demo, archived_at, created_at, updated_at',
  legal_basis_assessments:
    'id, version, purpose, legitimate_interest, necessity, data_categories, data_sources, expectations, risks, safeguards, conclusion, approved_at, review_due_on, revoked_at, created_at',
  companies:
    'id, display_name, legal_name, cnpj, primary_domain, city, uf, cnae_main, size_band, lifecycle, origin, last_investigated_at, is_demo, created_at, updated_at',
  suppression_entries:
    'id, company_id, cnpj_root, domain, reason, source, lifted_at, lift_reason, created_at',
  opportunities:
    'id, company_id, offer_id, stage, priority, value_estimate_cents, value_basis, next_action, next_action_due_at, lost_reason, source, closed_at, is_demo, created_at, updated_at',
  opportunity_stage_changes: 'id, opportunity_id, from_stage, to_stage, note, created_at',
  tasks:
    'id, opportunity_id, company_id, kind, title, notes, due_at, status, origin, completed_at, cancel_reason, is_demo, created_at, updated_at',
};
const PAGE = 1000;

async function readAll(table, columns, filter) {
  const rows = [];
  for (let from = 0; ; from += PAGE) {
    let query = db
      .from(table)
      .select(columns)
      .order('id')
      .range(from, from + PAGE - 1);
    if (filter) query = filter(query);
    const { data, error } = await query;
    if (error) throw new Error(`Falha ao ler ${table}: ${error.message}`);
    rows.push(...data);
    if (data.length < PAGE) return rows;
  }
}

const tabelas = {};
for (const [table, columns] of Object.entries(TABLES)) {
  tabelas[table] = await readAll(table, columns);
}
const now = new Date();
// Contatos registrados: só os que ainda estão no prazo de guarda e não são exemplo (DEMO).
tabelas.interactions = await readAll(
  'interactions',
  'id, opportunity_id, company_id, direction, channel, occurred_at, summary, body, message_id, counterpart_role, retention_until, is_demo, created_at',
  (q) => q.gt('retention_until', now.toISOString()).eq('is_demo', false),
);
// Opt-out de pessoas (regra 7): só quem pediu para não ser contatado, e só o que forma a
// identidade (nome, profissão, organização, UF). O app novo grava o código da identidade, não o nome.
tabelas.people = await readAll(
  'people',
  'id, full_name, profession, organization_name, uf, opted_out_at, is_demo',
  (q) => q.not('opted_out_at', 'is', null),
);
// Os bloqueios de pessoas do app antigo estão guardados como código (HMAC com a chave do servidor):
// vêm só o tipo e o motivo, para o app novo dizer quantos não dá para trazer.
tabelas.person_suppressions = await readAll('person_suppressions', 'id, kind, reason');
// Texto das mensagens que saíram: o contato registrado aponta para a mensagem aprovada. Busca pelo
// id (de 100 em 100), sem filtrar pelo estado, para não perder uma descartada depois do envio.
const sent = [
  ...new Set(
    tabelas.interactions
      .filter((i) => i.direction === 'outbound' && i.message_id)
      .map((i) => i.message_id),
  ),
];
tabelas.outbound_messages = [];
for (let k = 0; k < sent.length; k += 100) {
  const ids = sent.slice(k, k + 100);
  tabelas.outbound_messages.push(
    ...(await readAll('outbound_messages', 'id, kind, channel, subject, body, status', (q) =>
      q.in('id', ids),
    )),
  );
}

const stamp = now.toISOString().slice(0, 10);
const dir = process.argv[2] || join(homedir(), 'Downloads');
const file = join(dir, `prospector-exportacao-${stamp}.json`);
writeFileSync(
  file,
  JSON.stringify({
    formato: 'prospector-exportacao',
    versao: 1,
    geradoEm: now.toISOString(),
    tabelas,
  }),
);

console.log('Exportação pronta (nada foi alterado no banco):');
for (const [table, rows] of Object.entries(tabelas)) console.log(`  ${table}: ${rows.length}`);
console.log(`\nArquivo: ${file}`);
console.log(
  'Ele tem dados de empresas, o texto de mensagens trocadas e o nome de quem pediu opt-out. Importe no app (Configurações › Importar do Prospector antigo) e apague o arquivo depois.',
);
