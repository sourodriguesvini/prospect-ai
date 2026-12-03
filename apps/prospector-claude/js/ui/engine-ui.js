// Estado do motor (Claude Code deste computador) na tela: resumo para o menu e aviso com a ação
// que destrava. O motor está em ../lib/engine.js.
import { h, link } from '../lib/dom.js';
import {
  detectEngine,
  engine,
  installOrOpen,
  managePermissions,
  requestPermission,
  startLogin,
} from '../lib/engine.js';

/** Resumo curto: { tone: ''|'ok'|'warn'|'bad', text }. */
export function engineSummary() {
  switch (engine.status) {
    case 'checking':
      return { tone: '', text: 'Procurando o Claude Code…' };
    case 'ready':
      return engine.run
        ? { tone: 'ok', text: `Claude Code trabalhando: ${engine.run.label}` }
        : { tone: 'ok', text: `Claude Code ${engine.version} conectado` };
    case 'logged-out':
      return { tone: 'warn', text: 'Claude Code sem login' };
    case 'api-key':
      return { tone: 'bad', text: 'Claude Code com chave de API' };
    case 'missing':
    case 'cmd-only':
    case 'bad-path':
      return { tone: 'bad', text: 'Claude Code não encontrado' };
    case 'needs-permission':
      return { tone: 'warn', text: 'Falta permissão no computador' };
    case 'not-desktop':
      return { tone: '', text: 'Pesquisa só no app instalado' };
    default:
      return { tone: 'bad', text: 'Falha ao conferir o Claude Code' };
  }
}

const row = (...kids) => h('div', { class: 'row' }, ...kids);
const ghost = (label, onclick) =>
  h('button', { class: 'btn ghost', type: 'button', onclick }, label);

/** Aviso com a ação que destrava o motor; null quando está tudo certo. */
export function engineBanner() {
  const e = engine;
  const rows = [];
  switch (e.status) {
    case 'ready':
    case 'checking':
      break;
    case 'logged-out':
      rows.push(
        h(
          'p',
          {},
          'O Claude Code deste computador não está conectado à sua conta. Entre uma vez; o login fica salvo.',
        ),
        row(
          h(
            'button',
            { class: 'btn', type: 'button', disabled: Boolean(e.loginProc), onclick: startLogin },
            e.loginProc ? 'Aguardando o navegador…' : 'Entrar na conta',
          ),
          ghost('Já entrei', detectEngine),
          h('span', { class: 'muted small' }, 'Ou rode claude auth login num terminal.'),
        ),
      );
      break;
    case 'api-key':
      rows.push(
        h(
          'p',
          {},
          'O Claude Code está usando uma chave de API (cobrança por uso). Este app só trabalha pela assinatura, para não gerar custo sem aprovação. Entre com a conta do Claude (claude auth login) e confira.',
        ),
        row(ghost('Conferir de novo', detectEngine)),
      );
      break;
    case 'missing':
    case 'cmd-only':
    case 'bad-path':
      rows.push(
        h(
          'p',
          {},
          e.status === 'cmd-only'
            ? 'Achei só o claude.cmd, que o app não pode rodar. Informe o caminho do claude.exe em Configurações, Motor.'
            : e.status === 'bad-path'
              ? 'O caminho informado em Configurações precisa terminar em .exe e não pode ter aspas nem símbolos de terminal.'
              : 'Não achei o claude.exe. Instale o Claude Code ou informe o caminho em Configurações, Motor.',
        ),
        row(
          ghost('Procurar de novo', detectEngine),
          h('a', { class: 'btn ghost', href: '#motor' }, 'Abrir ajustes do motor'),
        ),
      );
      break;
    case 'needs-permission':
      rows.push(
        h(
          'p',
          {},
          'Para pesquisar e escrever, o app roda o Claude Code deste computador. Isso pede a permissão de acesso ao computador (rodar programas e gravar arquivos). O app só roda o claude.exe, com pesquisa e leitura de páginas.',
        ),
        row(
          e.permission === 'denied'
            ? h(
                'button',
                { class: 'btn', type: 'button', onclick: managePermissions },
                'Rever permissões',
              )
            : h(
                'button',
                { class: 'btn', type: 'button', onclick: requestPermission },
                'Permitir acesso',
              ),
          e.permission === 'unavailable'
            ? h(
                'span',
                { class: 'muted small' },
                'A permissão ainda não está disponível. Tente de novo em alguns segundos.',
              )
            : null,
        ),
      );
      break;
    case 'not-desktop':
      rows.push(
        h(
          'p',
          {},
          'Aqui você consulta tudo o que já foi feito. Para pesquisar e escrever, o app precisa estar instalado: ele roda o Claude Code do seu computador.',
        ),
        e.install === 'available' || e.install === 'installed'
          ? row(
              h(
                'button',
                { class: 'btn', type: 'button', onclick: installOrOpen },
                e.install === 'installed' && e.desktop?.install?.open
                  ? 'Abrir o app'
                  : 'Instalar como app',
              ),
            )
          : h(
              'p',
              { class: 'muted small' },
              'Instale pelo Claude para desktop: menu do artefato, Instalar como app.',
            ),
      );
      break;
    default:
      rows.push(
        h('p', {}, e.message || 'Algo falhou.'),
        row(ghost('Tentar de novo', detectEngine)),
      );
  }
  if (e.loginLog && e.status !== 'ready') {
    const pre = h('pre', { class: 'log' });
    let last = 0;
    for (const m of e.loginLog.matchAll(/https:\/\/[^\s"'<>]+/g)) {
      pre.append(e.loginLog.slice(last, m.index), link(m[0]));
      last = m.index + m[0].length;
    }
    pre.append(e.loginLog.slice(last));
    rows.push(pre);
  }
  if (!rows.length) return null;
  return h('section', { class: 'card banner', role: 'status' }, ...rows);
}
