// O que mudou entre duas investigações da mesma empresa (A6), em texto montado pelo sistema, como
// o `detectChanges` do Prospector (packages/domain/src/investigation/changes.ts). O dossiê novo é
// do Claude, então só se compara o que é estável entre duas leituras: o veredito, o site oficial e
// os acontecimentos com fonte (pela URL). Oferta e resumo são reescritos a cada leitura e dariam
// "mudança" falsa; o que o Claude disse que mudou entra à parte, marcado como leitura dele.
import { hostOf, urlKey } from './dom.js';
import { VERDICTS } from './catalog.js';

function fold(text) {
  return String(text || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function quoted(items, max = 3) {
  const shown = items.slice(0, max).map((item) => `"${item}"`);
  const rest = items.length - shown.length;
  return rest > 0 ? `${shown.join(', ')} e mais ${rest}` : shown.join(', ');
}

const cut = (text) => (text.length > 300 ? `${text.slice(0, 299)}…` : text);

/** `previous` e `current` são o `result` conferido de duas análises concluídas. */
export function compareAnalyses(previous, current) {
  if (!previous || !current) return [];
  const changes = [];
  const push = (kind, text) => changes.push({ kind, text: cut(text), claimIds: [] });

  const before = previous.thesis?.verdict;
  const after = current.thesis?.verdict;
  if (before && after && before !== after)
    push(
      'verdict_changed',
      `O veredito mudou de "${VERDICTS[before]?.label || before}" para "${VERDICTS[after]?.label || after}".`,
    );

  const oldSite = previous.company?.website;
  const newSite = current.company?.website;
  const oldHost = hostOf(oldSite) || fold(oldSite);
  const newHost = hostOf(newSite) || fold(newSite);
  if (oldHost && newHost && oldHost !== newHost)
    push('site_changed', `O site considerado oficial mudou de ${oldSite} para ${newSite}.`);

  const seen = new Set();
  for (const e of previous.events || []) {
    if (e.sourceUrl) seen.add(`u:${urlKey(e.sourceUrl)}`);
    if (e.title) seen.add(`t:${fold(e.title)}`);
  }
  const fresh = (current.events || []).filter(
    (e) =>
      e.title &&
      !(e.sourceUrl && seen.has(`u:${urlKey(e.sourceUrl)}`)) &&
      !seen.has(`t:${fold(e.title)}`),
  );
  if (fresh.length)
    push(
      'new_signal',
      `${fresh.length === 1 ? 'Acontecimento novo' : 'Acontecimentos novos'}: ${quoted(
        fresh.map((e) => (e.date ? `${e.title} (${e.date})` : e.title)),
      )}.`,
    );
  return changes;
}
