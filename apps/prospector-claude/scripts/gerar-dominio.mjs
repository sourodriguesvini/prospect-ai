// Gera js/vendor/dominio.js: as regras puras do Prospector (packages/domain) e os contratos
// (packages/contracts, com Zod) num módulo ES só, para o artefato usar as MESMAS regras do app
// atual sem reescrever nada. Rode na raiz do repositório depois de mudar o domínio ou os contratos:
//   node apps/prospector-claude/scripts/gerar-dominio.mjs
// O arquivo gerado não se edita à mão.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../../..');
const out = resolve(here, '../js/vendor/dominio.js');
const sources = ['packages/domain/src', 'packages/contracts/src'];

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return walk(p);
    return /\.ts$/.test(name) && !/\.test\.ts$/.test(name) ? [p] : [];
  });
}

/** Impressão digital das fontes, para saber se o arquivo gerado está em dia. */
export function sourceHash() {
  const hash = createHash('sha256');
  for (const dir of sources)
    for (const file of walk(join(repo, dir)).sort()) {
      hash.update(relative(repo, file).split(sep).join('/'));
      hash.update(readFileSync(file));
    }
  return hash.digest('hex').slice(0, 16);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const entry = join(here, '.entrada-dominio.ts');
  writeFileSync(
    entry,
    "export * from '../../../packages/domain/src/index';\nexport * from '../../../packages/contracts/src/index';\n",
  );
  // O rolldown vem com o Vite do monorepo (não é dependência deste app, que não tem package.json).
  const store = join(repo, 'node_modules/.pnpm');
  const pkg = readdirSync(store).find((d) => /^rolldown@\d/.test(d));
  if (!pkg)
    throw new Error('rolldown não encontrado em node_modules/.pnpm: rode pnpm install na raiz.');
  const { build } = await import(
    pathToFileURL(join(store, pkg, 'node_modules/rolldown/dist/index.mjs')).href
  );
  const result = await build({
    input: entry,
    cwd: join(repo, 'packages/domain'),
    platform: 'browser',
    write: false,
    output: { format: 'esm', minify: true },
    logLevel: 'warn',
  });
  const code = result.output[0].code;
  const header = `// GERADO por scripts/gerar-dominio.mjs a partir de packages/domain e packages/contracts. Não edite.\n// fontes: ${sourceHash()}\n`;
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, header + code);
  const { unlinkSync } = await import('node:fs');
  unlinkSync(entry);
  console.log(`dominio.js: ${(Buffer.byteLength(header + code) / 1024).toFixed(0)} KiB`);
}
