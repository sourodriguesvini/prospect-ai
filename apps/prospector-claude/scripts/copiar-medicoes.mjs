// Copia o METRICS_SCRIPT do capturador do Prospector atual para js/lib/marca-medicoes.js (A8).
// Rode na raiz do repositório quando o original mudar:
//   node apps/prospector-claude/scripts/copiar-medicoes.mjs
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const SOURCE = 'packages/integrations/src/web/brand-capturer.ts';
const TARGET = 'apps/prospector-claude/js/lib/marca-medicoes.js';
const OPEN = 'export const METRICS_SCRIPT = String.raw`';
const src = readFileSync(SOURCE, 'utf8');
const start = src.indexOf(OPEN);
const end = src.indexOf('})()`;', start);
if (start < 0 || end < 0) throw new Error('METRICS_SCRIPT não encontrado no original.');
const body = src.slice(start + OPEN.length, end + 4);
if (/`|\$\{/.test(body)) throw new Error('O script tem crase ou ${: não cabe no String.raw.');
const hash = createHash('sha256').update(body).digest('hex').slice(0, 16);
const out = [
  '// Medições da página capturada (A8): o mesmo script do Prospector atual',
  '// (packages/integrations/src/web/brand-capturer.ts, METRICS_SCRIPT), copiado sem mudança porque o',
  '// pacote de integrações não entra no domínio gerado. Roda dentro da página, pelo navegador sem janela;',
  `// o resultado passa pelo contrato BrandMetrics. Impressão digital da cópia: ${hash}.`,
  '// Ao mudar o original, copie de novo (node apps/prospector-claude/scripts/copiar-medicoes.mjs).',
  `export const METRICS_SCRIPT_HASH = '${hash}';`,
  '',
  `export const METRICS_SCRIPT = String.raw\`${body}\`;`,
  '',
].join('\n');
writeFileSync(TARGET, out);
console.log(`ok ${hash}`);
