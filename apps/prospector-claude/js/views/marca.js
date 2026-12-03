// Seção "Marca e site" do dossiê (A8): capturar e auditar a marca, o andamento, as capturas, a nota
// por critério da rubrica, o posicionamento visual, as medições e o que a conferência descartou.
// Só desenha; o estado (auditorias, imagens carregadas) vem da tela de Empresas.
import { KIND_LABELS } from '../lib/catalog.js';
import { formatDuration, formatWhen, h, link } from '../lib/dom.js';
import { engine } from '../lib/engine.js';
import {
  FINDING_NATURE_LABELS,
  PHASE_LABELS,
  PROMPT_VERSION,
  activeBrand,
  brandBlocked,
  cancelBrand,
  captureImage,
  showCaptureFolder,
} from '../services/brand.js';
import { block } from './dossier.js';

const PART_LABELS = {
  desktop: 'Computador (primeiras telas)',
  'desktop-footer': 'Computador (rodapé)',
  mobile: 'Celular (primeiras telas)',
};
const STATUS_WORDS = {
  done: 'pronta',
  blocked: 'recusada pelo site',
  error: 'falhou',
  canceled: 'cancelada',
  running: 'em andamento',
};
const SCORE_WORDS = { 1: 'muito fraco', 2: 'fraco', 3: 'adequado', 4: 'bom', 5: 'exemplar' };
const confidenceLevel = (c) => (c >= 0.8 ? 'alta' : c >= 0.6 ? 'média' : 'baixa');

/**
 * @param {object} company
 * @param {{ brands: object[], brandsState: string, brandId: string|null, images: Map<string,string>,
 *   onStart: () => void, onSelect: (id: string) => void, rerender: () => void }} ui
 */
export function brandSection(company, ui) {
  const live = activeBrand.companyId === company.id;
  const brands = ui.brands || [];
  const current =
    brands.find((b) => b.id === ui.brandId && !(live && b.id === activeBrand.brandId)) ||
    brands.find((b) => b.status === 'done');
  const last = brands.find((b) => !(live && b.id === activeBrand.brandId));
  const blocked = brandBlocked(company);
  const kids = [];

  kids.push(
    h(
      'div',
      { class: 'actions' },
      h(
        'button',
        {
          class: 'btn small',
          type: 'button',
          disabled: Boolean(blocked) || !ui.ready,
          onclick: ui.onStart,
        },
        brands.some((b) => b.status === 'done') ? 'Capturar de novo' : 'Capturar e auditar a marca',
      ),
      blocked && !live ? h('span', { class: 'muted small' }, blocked) : null,
    ),
  );
  if (!brands.length && !live)
    kids.push(
      h(
        'p',
        { class: 'muted small' },
        'Abre a página inicial no computador e no celular (Edge ou Chrome sem janela, perfil vazio), respeitando o robots.txt, mede cores, fontes, contraste e chamadas, e o Claude Code avalia as capturas pela rubrica das suas ofertas. Leva de 2 a 6 minutos e conta no limite da assinatura. As imagens ficam neste computador (só a captura mais nova de cada empresa) e vão ao Claude apenas para esta auditoria.',
      ),
    );
  // A tentativa mais recente falhou, mas há uma auditoria pronta antes dela: mostra as duas, para
  // a falha não esconder o que já vale (e o que a abordagem usa).
  const lastDone = brands.find((b) => b.status === 'done' && b.id !== current?.id);
  const alsoDone =
    current && current.status !== 'done' && current.id === last?.id ? lastDone : null;
  const shownDone = current?.status === 'done' ? current : alsoDone;
  if (live) kids.push(progress());
  if (current) kids.push(...auditView(current, ui));
  else if (last && last.status !== 'done') kids.push(statusBox(last, live));
  if (alsoDone)
    kids.push(
      h(
        'p',
        { class: 'small muted' },
        'Abaixo, a última auditoria concluída, que continua valendo para a abordagem.',
      ),
      ...auditView(alsoDone, ui),
    );
  if (brands.length > 1 || (current && last && last.id !== current.id))
    kids.push(historyView(brands, current, ui));

  return block(
    'Marca e site',
    shownDone?.finishedAt ? `auditoria de ${formatWhen(shownDone.finishedAt)}` : null,
    ...kids.filter(Boolean),
  );
}

function progress() {
  const run = engine.run?.context?.kind === 'marca' ? engine.run : null;
  const phase = PHASE_LABELS[activeBrand.phase] || 'Preparando';
  const elapsed = formatDuration(Date.now() - activeBrand.startedAt) || '0 s';
  return h(
    'section',
    { class: 'run', 'aria-label': 'Captura da marca em andamento' },
    h(
      'div',
      { class: 'row' },
      h('span', { class: 'spinner', 'aria-hidden': 'true' }),
      h('h2', {}, phase),
      h('span', { id: 'brand-elapsed', class: 'muted small num' }, elapsed),
      h(
        'button',
        {
          class: 'btn ghost small',
          type: 'button',
          disabled: activeBrand.canceled,
          onclick: cancelBrand,
        },
        activeBrand.canceled ? 'Cancelando…' : 'Cancelar',
      ),
    ),
    activeBrand.phase === 'waiting' && activeBrand.detail
      ? h('p', { class: 'small muted' }, `Em andamento: ${activeBrand.detail}.`)
      : null,
    run
      ? h(
          'ol',
          { id: 'brand-log', 'aria-live': 'polite' },
          run.log
            .slice(-8)
            .map((item) =>
              h('li', {}, h('span', { class: 'muted num' }, item.time), h('span', {}, item.text)),
            ),
        )
      : null,
  );
}

function statusBox(b, live) {
  if (b.status === 'running' && live) return null;
  const text =
    b.status === 'running'
      ? 'Esta captura foi interrompida (o app foi fechado antes de terminar).'
      : b.error || 'A captura não terminou.';
  return h(
    'div',
    { class: `box ${b.status === 'canceled' ? '' : b.status === 'blocked' ? '' : 'warn'}` },
    h('p', {}, text),
    b.discards?.length
      ? h(
          'ul',
          { class: 'small' },
          b.discards.slice(0, 8).map((d) => h('li', {}, d)),
        )
      : null,
    h('p', { class: 'small muted' }, formatWhen(b.createdAt)),
  );
}

function auditView(b, ui) {
  if (b.status !== 'done') return [statusBox(b, false)];
  const out = [];
  if (b.noArchive)
    out.push(
      h(
        'div',
        { class: 'box' },
        h(
          'p',
          { class: 'small' },
          'O site pede para não guardar cópia (noarchive): as capturas foram lidas pelo Claude só para a auditoria e depois apagadas, e o texto da página (título, H1, chamadas) não foi guardado.',
        ),
      ),
    );
  out.push(shotsView(b, ui));
  if (b.positioning)
    out.push(
      h(
        'div',
        { class: 'pair' },
        h('span', { class: 'k' }, 'Posicionamento visual'),
        h(
          'div',
          {},
          h('p', {}, b.positioning.statement),
          b.positioning.reasoning
            ? h('p', { class: 'small muted' }, b.positioning.reasoning)
            : null,
          h(
            'p',
            { class: 'small muted' },
            `${KIND_LABELS.inference}, confiança ${confidenceLevel(b.positioning.confidence)}`,
            b.positioning.basedOn?.length
              ? ` · com base em ${b.positioning.basedOn.join(', ')}`
              : '',
          ),
        ),
      ),
    );
  out.push(findingsView(b));
  out.push(metricsView(b));
  if (b.discards?.length)
    out.push(
      h(
        'details',
        {},
        h('summary', {}, `Descartado pela conferência (${b.discards.length})`),
        h(
          'ul',
          { class: 'bullets small' },
          b.discards.map((d) => h('li', {}, d)),
        ),
      ),
    );
  out.push(trailView(b));
  return out;
}

function shotsView(b, ui) {
  const parts = [...(b.captures?.desktop?.parts || []), ...(b.captures?.mobile?.parts || [])];
  if (!b.imagesKept || !parts.length)
    return h(
      'p',
      { class: 'small muted' },
      b.imagesNote ||
        (b.noArchive
          ? 'Imagens apagadas a pedido do site.'
          : 'As imagens desta captura não estão mais neste computador.'),
    );
  const figures = parts.map((p) => {
    const key = `${b.id}/${p.file}`;
    const src = ui.images.get(key);
    if (src === undefined) {
      ui.images.set(key, 'loading');
      captureImage(b, p.file).then((data) => {
        ui.images.set(key, data || 'missing');
        ui.rerender();
      });
    }
    const ready = src && src !== 'loading' && src !== 'missing';
    return h(
      'figure',
      { class: `shot ${p.part === 'mobile' ? 'mobile' : ''}` },
      h(
        'div',
        {
          class: 'shot-frame',
          tabindex: '0',
          'aria-label': `${PART_LABELS[p.part] || p.part}, role para ver`,
        },
        ready
          ? h('img', {
              src,
              alt: `Captura do site de ${b.companyName || 'empresa'}: ${PART_LABELS[p.part] || p.part}`,
              width: String(p.width),
              height: String(p.height),
              loading: 'lazy',
            })
          : h(
              'p',
              { class: 'muted small' },
              src === 'missing' ? 'Imagem não encontrada no computador.' : 'Carregando a imagem…',
            ),
      ),
      h(
        'figcaption',
        { class: 'small muted' },
        `${PART_LABELS[p.part] || p.part} · ${p.width}×${p.height}`,
      ),
    );
  });
  return h(
    'div',
    {},
    h('div', { class: 'shots' }, figures),
    engine.desktop?.shell?.showItemInFolder
      ? h(
          'button',
          { class: 'linkish small', type: 'button', onclick: () => showCaptureFolder(b) },
          'Abrir a pasta das capturas',
        )
      : null,
  );
}

function findingsView(b) {
  const metricText = new Map((b.metricRefs || []).map((m) => [m.ref, m.text]));
  const findings = [...(b.findings || [])];
  return h(
    'div',
    {},
    h(
      'h3',
      { class: 'small' },
      `Rubrica (${findings.length} de ${(b.rubric || []).length} critérios avaliados)`,
    ),
    h(
      'ul',
      { class: 'evidence' },
      findings.map((f) =>
        h(
          'li',
          { class: 'claim' },
          h(
            'div',
            { class: 'top-line' },
            h('strong', {}, f.label),
            h(
              'span',
              {
                class: 'meter',
                role: 'img',
                'aria-label': `Nota ${f.score} de 5 (${SCORE_WORDS[f.score]})`,
              },
              [1, 2, 3, 4, 5].map((n) => h('i', { class: n <= f.score ? 'on' : '' })),
            ),
            h('span', { class: 'num' }, `${f.score}/5 ${SCORE_WORDS[f.score] || ''}`),
            h('span', {}, FINDING_NATURE_LABELS[f.nature] || ''),
          ),
          h('p', {}, f.observation),
          h(
            'p',
            { class: 'small muted' },
            [
              `${KIND_LABELS.inference}, confiança ${confidenceLevel(f.confidence)}`,
              f.images?.length
                ? `visto na captura do ${f.images.map((v) => (v === 'mobile' ? 'celular' : 'computador')).join(' e ')}`
                : '',
            ]
              .filter(Boolean)
              .join(' · '),
          ),
          f.metrics?.length
            ? h(
                'ul',
                { class: 'bullets small muted' },
                f.metrics.map((r) => h('li', {}, `${r}: ${metricText.get(r) || ''}`)),
              )
            : null,
        ),
      ),
    ),
  );
}

function metricsView(b) {
  const refs = b.metricRefs || [];
  if (!refs.length) return null;
  return h(
    'details',
    {},
    h('summary', {}, `Medições do navegador (${refs.length}): fatos medidos, não opinião`),
    h(
      'ul',
      { class: 'bullets small' },
      refs.map((m) => h('li', {}, h('span', { class: 'num muted' }, `${m.ref} `), m.text)),
    ),
  );
}

function trailView(b) {
  const u = b.usage || {};
  const d = b.captures?.desktop || {};
  const m = b.captures?.mobile || {};
  const blockedOf = (v) =>
    v.blocked ? v.blocked.private + v.blocked.restricted + v.blocked.other : 0;
  const bits = [
    formatDuration(b.durationMs),
    b.model ? `modelo ${b.model}` : '',
    typeof u.costUsd === 'number'
      ? `equivalente a US$ ${u.costUsd.toFixed(2)} na API (pago pela assinatura)`
      : '',
  ].filter(Boolean);
  return h(
    'details',
    {},
    h('summary', {}, 'Como esta auditoria foi feita'),
    h(
      'div',
      { class: 'evidence' },
      h('p', { class: 'small muted num' }, bits.join(' · ')),
      h(
        'ul',
        { class: 'bullets small' },
        h('li', {}, 'robots.txt conferido antes de abrir o site.'),
        h(
          'li',
          {},
          'Página aberta: ',
          b.finalUrl ? link(b.finalUrl, b.finalUrl.replace(/^https?:\/\//, '')) : b.url || '',
        ),
        h(
          'li',
          {},
          `Computador: ${d.requests ?? 0} pedido(s) de rede, ${blockedOf(d)} recusado(s) (${d.blocked?.restricted ?? 0} de redes sociais, ${d.blocked?.private ?? 0} para endereço interno).`,
        ),
        m.failure
          ? h(
              'li',
              {},
              m.failure === 'redirect_disallowed'
                ? 'Celular: o site levou a um endereço que o robots.txt não permite; a captura do celular foi apagada.'
                : m.failure === 'bot_challenge'
                  ? 'Celular: tela anti-robô no lugar da página; a captura do celular foi apagada.'
                  : 'Celular: a página não abriu nesta janela.',
            )
          : h(
              'li',
              {},
              `Celular: ${m.requests ?? 0} pedido(s) de rede, ${blockedOf(m)} recusado(s).`,
            ),
        h(
          'li',
          {},
          b.imagesRead?.length
            ? `O Claude Code abriu: ${b.imagesRead.join(', ')}.`
            : 'O Claude Code não abriu nenhuma imagem; só as medições contaram.',
        ),
        h(
          'li',
          {},
          b.analysisId
            ? 'O contexto do negócio veio do último dossiê.'
            : 'Sem dossiê da empresa: a adequação ao público foi avaliada sem esse contexto.',
        ),
      ),
      h(
        'p',
        { class: 'small muted' },
        `Prompt ${b.promptVersion || PROMPT_VERSION}. O Claude Code só podia ler as imagens desta captura (sem pesquisa, sem páginas); elas foram ao Claude só para esta auditoria, e nenhuma mensagem saiu para a empresa.`,
      ),
    ),
  );
}

function historyView(brands, current, ui) {
  return h(
    'details',
    {},
    h('summary', {}, `Capturas anteriores (${brands.length})`),
    h(
      'div',
      { class: 'history' },
      brands.map((b) =>
        h(
          'button',
          {
            type: 'button',
            'aria-current': current?.id === b.id ? 'true' : 'false',
            onclick: () => ui.onSelect(b.id),
          },
          h('span', { class: 'num' }, formatWhen(b.createdAt)),
          h(
            'span',
            { class: 'muted small' },
            b.status === 'running' && activeBrand.brandId !== b.id
              ? 'interrompida'
              : STATUS_WORDS[b.status] || b.status,
          ),
        ),
      ),
    ),
  );
}
