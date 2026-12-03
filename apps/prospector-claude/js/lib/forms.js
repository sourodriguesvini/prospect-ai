// Formulários das fatias A3 em diante: campos com erro por caminho (o mesmo caminho que o Zod e
// as regras do domínio devolvem, ex.: "criteria.1.key"), conversores de texto e um erro tipado
// que as telas sabem mostrar. Nada aqui fala com o banco.
import { h } from './dom.js';

/** Erro de formulário: `fields` por caminho e `form` para o que não é de um campo só. */
export class FormError extends Error {
  constructor(fields = {}, form = []) {
    const first = form[0] || Object.values(fields)[0] || 'Confira os campos.';
    super(first);
    this.fields = fields;
    this.form = form;
  }
}

/** Valida com um schema Zod do domínio; em falha, FormError com a mensagem de cada campo. */
export function parseWith(Schema, raw) {
  const parsed = Schema.safeParse(raw);
  if (parsed.success) return parsed.data;
  const fields = {};
  const form = [];
  for (const issue of parsed.error.issues) {
    const path = issue.path.join('.');
    if (!path) form.push(issue.message);
    else if (!fields[path]) fields[path] = issue.message;
  }
  throw new FormError(fields, form);
}

/** Problemas das regras do domínio ({field, code, message}) viram FormError. */
export function assertNoIssues(issues, lead = '') {
  if (!issues?.length) return;
  const fields = {};
  const form = lead ? [lead] : [];
  for (const issue of issues) {
    if (!issue.field || issue.field === '_form') form.push(issue.message);
    else if (!fields[issue.field]) fields[issue.field] = issue.message;
  }
  throw new FormError(fields, form);
}

// ---------------------------------------------------------------------------------------------
// Conversores de texto (os mesmos do app atual, apps/web/src/lib/form-data.ts)
// ---------------------------------------------------------------------------------------------

/** Um item por linha, sem linhas vazias. */
export const lines = (text) =>
  String(text || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

/** Exemplos longos separados por uma linha só com "---". */
export const blocks = (text) =>
  String(text || '')
    .split(/\r?\n\s*---\s*\r?\n/)
    .map((b) => b.trim())
    .filter(Boolean);

export const joinBlocks = (items) => (items || []).join('\n---\n');

/** "15.000,00" ou "15000" → centavos; vazio → null; texto inválido → NaN (o schema recusa). */
export function brlToCents(value) {
  const raw = String(value ?? '')
    .replace(/R\$\s*/i, '')
    .trim();
  if (!raw) return null;
  const normalized = raw.includes(',') ? raw.replace(/\./g, '').replace(',', '.') : raw;
  const number = Number(normalized);
  return Number.isFinite(number) ? Math.round(number * 100) : Number.NaN;
}

export function centsToBrl(cents) {
  if (cents == null) return '';
  return (cents / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 });
}

export const formatBrl = (cents) =>
  cents == null
    ? ''
    : (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

/** "Curitiba/PR" ou "Curitiba - PR" → {name, uf}; sem UF, uf fica '' (o schema recusa). */
export function parseMunicipality(text) {
  const m = /^(.+?)\s*(?:\/|\s-\s|,)\s*([A-Za-z]{2})$/.exec(String(text).trim());
  return m ? { name: m[1].trim(), uf: m[2].toUpperCase() } : { name: String(text).trim(), uf: '' };
}

export const municipalityText = (m) => `${m.name}/${m.uf}`;

/** Número inteiro do campo; vazio → null. */
export function intOrNull(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : Number.NaN;
}

// ---------------------------------------------------------------------------------------------
// Campos
// ---------------------------------------------------------------------------------------------

/**
 * Campo com rótulo, dica e lugar para o erro. `path` é o caminho do erro (padrão: name).
 * `control` pode ser um elemento pronto (select, grupo de caixas).
 */
export function field(label, control, { hint = '', path = '', required = false } = {}) {
  const errorPath = path || control.getAttribute?.('name') || '';
  return h(
    'label',
    { class: 'field', 'data-path': errorPath || null },
    h(
      'span',
      {},
      label,
      required ? h('span', { class: 'req', 'aria-hidden': 'true' }, ' *') : null,
    ),
    control,
    hint ? h('span', { class: 'hint' }, hint) : null,
    h('span', { class: 'field-error', role: 'alert' }),
  );
}

export function input(name, value = '', attrs = {}) {
  return h('input', { type: 'text', name, value: value ?? '', ...attrs });
}

export function area(name, value = '', attrs = {}) {
  const el = h('textarea', { name, rows: attrs.rows || 4, ...attrs });
  el.value = value ?? '';
  return el;
}

export function select(name, options, value = '', attrs = {}) {
  const el = h(
    'select',
    { name, ...attrs },
    options.map(([v, label]) => h('option', { value: v }, label)),
  );
  el.value = value ?? '';
  return el;
}

/** Grupo de caixas de marcar com o mesmo `name`. */
export function checks(name, options, selected = [], { columns = 2 } = {}) {
  return h(
    'div',
    { class: 'checks', style: `--cols:${columns}`, role: 'group' },
    options.map(([value, label]) =>
      h(
        'label',
        { class: 'check-item' },
        h('input', {
          type: 'checkbox',
          name,
          value,
          checked: selected.includes(value) ? true : null,
        }),
        h('span', {}, label),
      ),
    ),
  );
}

export const checkedValues = (form, name) =>
  [...form.querySelectorAll(`input[name="${name}"]:checked`)].map((i) => i.value);

/** Caixa de mensagens do formulário (erros gerais e "salvo"). */
export function formBox() {
  return h('div', { class: 'form-box', 'aria-live': 'polite' });
}

export function clearErrors(form) {
  for (const el of form.querySelectorAll('.field-error')) el.textContent = '';
  for (const el of form.querySelectorAll('[aria-invalid]')) el.removeAttribute('aria-invalid');
  const box = form.querySelector('.form-box');
  if (box) box.replaceChildren();
}

/**
 * Mostra o erro: cada caminho no seu campo (ou no campo-pai mais próximo) e o resto no topo.
 * Erros sem campo visível também vão para o topo, para nada ficar escondido.
 */
export function showErrors(form, error) {
  clearErrors(form);
  const box = form.querySelector('.form-box');
  const loose = [];
  if (error instanceof FormError) {
    for (const [path, message] of Object.entries(error.fields)) {
      const target = fieldFor(form, path);
      if (target) {
        target.querySelector('.field-error').textContent = message;
        target.querySelector('input, textarea, select')?.setAttribute('aria-invalid', 'true');
      } else loose.push(message);
    }
    loose.unshift(...error.form);
  } else loose.push(error?.message || 'Não foi possível salvar.');
  if (box && loose.length)
    box.replaceChildren(
      h(
        'div',
        { class: 'box bad' },
        loose.length === 1
          ? loose[0]
          : h(
              'ul',
              {},
              loose.map((m) => h('li', {}, m)),
            ),
      ),
    );
  (form.querySelector('[aria-invalid]') || box)?.scrollIntoView?.({ block: 'center' });
}

function fieldFor(form, path) {
  const parts = path.split('.');
  while (parts.length) {
    const el = form.querySelector(`[data-path="${CSS.escape(parts.join('.'))}"]`);
    if (el) return el;
    parts.pop();
  }
  return null;
}

export function showSaved(form, text) {
  const box = form.querySelector('.form-box');
  if (box) box.replaceChildren(h('div', { class: 'box ok' }, text));
}

/**
 * Liga o envio: desabilita os botões, chama `save()` e mostra erros. `save` devolve o texto de
 * sucesso (ou nada, quando a tela troca sozinha).
 */
export function onSubmit(form, save) {
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const buttons = [...form.querySelectorAll('button')];
    buttons.forEach((b) => (b.disabled = true));
    clearErrors(form);
    try {
      const message = await save(new FormData(form));
      if (message && form.isConnected) showSaved(form, message);
    } catch (error) {
      if (form.isConnected) showErrors(form, error);
    } finally {
      buttons.forEach((b) => (b.disabled = false));
    }
  });
}
