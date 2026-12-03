// E-mail (A4 e A7): quem assina as mensagens, a caixa de envio (SMTP e IMAP, senha só neste
// computador, conferência de login, SPF, DKIM e DMARC, e-mail de teste só para a própria caixa) e a
// prévia do modelo em HTML e texto, o mesmo `renderEmail` do Prospector. Rota: #email.
// Nada desta tela escreve para empresas.
import { formatWhen, h, replaceKeepingFocus } from '../lib/dom.js';
import { bus, store } from '../lib/store.js';
import { area, field, formBox, input, onSubmit, select } from '../lib/forms.js';
import {
  HOSTINGER_PRESET,
  MAILBOX_CHECK_LABELS,
  MAILBOX_STATUS_LABELS,
  checkMailbox,
  connectionKey,
  currentCheck,
  forgetPassword,
  helperBlocked,
  issuesFor,
  mail,
  mailboxFromForm,
  onMailbox,
  saveMailbox,
  savePassword,
  sendTestToSelf,
  statusOf,
  testBlocked,
  testRecipient,
  watchMailbox,
} from '../services/mailbox.js';
import {
  emailPreview,
  footerPolicy,
  onRelationship,
  saveSenderIdentity,
  senderIdentity,
} from '../services/relationship.js';
import { onStrategy, versionsOf } from '../services/strategy.js';
import {
  badge,
  card,
  confirmButton,
  emptyState,
  loading,
  pageHead,
  versionHistory,
} from '../ui/parts.js';
import { SOCIAL_NETWORK_LABELS, withContactFooter } from '../vendor/dominio.js';

const MAX_SOCIALS = 5;
/** Texto de exemplo da prévia (não é mensagem real: só mostra o desenho). */
const SAMPLE = {
  channel: 'email',
  subject: 'Exemplo de assunto',
  body: 'Olá!\n\nEste é um texto de exemplo, só para mostrar como o e-mail fica com a sua assinatura. As mensagens de verdade saem das oportunidades, depois da sua aprovação.\n\nAté breve,\nSua agência',
};

// Rótulos da conferência (os mesmos do Prospector, apps/web/src/lib/email-labels.ts).
const CONNECTION = {
  ok: 'Login aceito',
  auth_failed: 'Usuário ou senha recusados',
  unreachable: 'Servidor não respondeu',
  tls_failed: 'Falha na conexão segura (TLS)',
  not_tested: 'Não testado (falta a senha)',
};
const SPF = {
  ok: 'Autoriza o provedor',
  missing: 'Sem registro',
  multiple: 'Registros duplicados',
  permissive: 'Permissivo demais',
  without_provider: 'Não inclui o provedor',
  unknown: 'DNS não respondeu',
};
const DKIM = {
  ok: 'Chave publicada',
  missing: 'Sem chave publicada',
  unknown: 'DNS não respondeu',
};
const DMARC = {
  enforced: 'Política ativa',
  monitoring: 'Só monitora (p=none)',
  missing: 'Sem registro',
  unknown: 'DNS não respondeu',
};
const ITEMS = ['smtp', 'imap', 'spf', 'dkim', 'dmarc'];
const STATUS_TONE = { verified: 'success', unverified: 'warning', paused: '' };

function checkLabel(check, item) {
  if (item === 'smtp' || item === 'imap') return CONNECTION[check[item]] || check[item];
  if (item === 'spf') return SPF[check.spf] || check.spf;
  if (item === 'dkim') return DKIM[check.dkim] || check.dkim;
  return DMARC[check.dmarc] || check.dmarc;
}

function toneOf(issues, item) {
  const found = issues.filter((i) => i.item === item);
  if (found.some((i) => i.severity === 'blocking')) return 'danger';
  return found.length ? 'warning' : 'success';
}

const note = (n) => (n ? h('div', { class: `box ${n.tone}`, role: 'status' }, n.text) : null);

export function mount(root, route) {
  const s = { route, notice: null, dirty: false, notes: { box: null, pass: null, check: null } };
  // A caixa se redesenha sozinha (conferência em andamento, senha gravada): cada parte fica num
  // lugar próprio, e o que está sendo digitado não é apagado por um redesenho.
  const slots = {
    box: h('div', { class: 'slot' }),
    pass: h('div', { class: 'slot' }),
    check: h('div', { class: 'slot' }),
  };
  root.addEventListener('input', (event) => {
    if (slots.box.contains(event.target)) slots.box.dataset.dirty = '1';
    else if (slots.pass.contains(event.target)) {
      if (event.target.value) slots.pass.dataset.dirty = '1';
      else delete slots.pass.dataset.dirty;
    } else s.dirty = true;
  });

  const renderMail = () => {
    if (!slots.box.dataset.dirty) slots.box.replaceChildren(boxCard(s, slots, renderMail));
    if (!slots.pass.dataset.dirty) replaceKeepingFocus(slots.pass, passCard(s, slots, renderMail));
    replaceKeepingFocus(slots.check, checkCard(s, renderMail));
  };

  const render = () => {
    s.dirty = false;
    if (!store.db) {
      root.replaceChildren(
        pageHead({ title: 'E-mail' }),
        h('div', { class: 'box warn' }, 'Abra o app pelo claude.ai para salvar quem assina.'),
      );
      return;
    }
    if (!store.strategy.ready) {
      root.replaceChildren(pageHead({ title: 'E-mail' }), loading());
      return;
    }
    // Redesenho pelo banco (estratégia ou relacionamento mudou) não tira o foco do teclado.
    replaceKeepingFocus(root, ...screen(s, render, slots).filter(Boolean));
    renderMail();
  };
  const stopMail = watchMailbox();
  const offs = [
    onStrategy(() => !s.dirty && render()),
    onRelationship(() => !s.dirty && render()),
    onMailbox(renderMail),
    bus.on('engine', renderMail),
  ];
  render();
  return {
    update(next) {
      s.route = next;
      render();
    },
    destroy: () => {
      offs.forEach((off) => off());
      stopMail();
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Caixa de envio, senha e conferência
// ---------------------------------------------------------------------------------------------

function boxCard(s, slots, renderMail) {
  if (!mail.ready) return card('Caixa de envio', {}, loading());
  const m = mail.mailbox;
  const v = m || { address: '', displayName: '', username: '', ...HOSTINGER_PRESET };
  const status = statusOf(m);
  const form = h(
    'form',
    { class: 'form', novalidate: true },
    h(
      'div',
      { class: 'grid-2' },
      field(
        'Endereço que envia',
        input('address', v.address, { type: 'email', maxlength: 254, autocomplete: 'off' }),
        {
          required: true,
          hint: 'Do mesmo domínio do usuário abaixo. Um apelido da conta, como contato@, também vale.',
        },
      ),
      field('Nome do remetente', input('displayName', v.displayName, { maxlength: 80 }), {
        required: true,
        hint: 'Como aparece na caixa de entrada de quem recebe.',
      }),
      field(
        'Servidor de envio (SMTP)',
        input('smtpHost', v.smtpHost, { maxlength: 253, spellcheck: 'false' }),
        { required: true },
      ),
      field(
        'Porta SMTP',
        select(
          'smtpPort',
          [
            ['465', '465 (SSL)'],
            ['587', '587 (STARTTLS)'],
          ],
          String(v.smtpPort),
        ),
        { hint: '465 (SSL) é o padrão da Hostinger; 587 usa STARTTLS.' },
      ),
      field(
        'Servidor de entrada (IMAP)',
        input('imapHost', v.imapHost, { maxlength: 253, spellcheck: 'false' }),
        { required: true },
      ),
      field('Porta IMAP', select('imapPort', [['993', '993 (SSL)']], String(v.imapPort))),
      field(
        'Usuário',
        input('username', v.username, { maxlength: 254, autocomplete: 'off', spellcheck: 'false' }),
        { required: true, hint: 'Na Hostinger, é o próprio endereço de e-mail.' },
      ),
      field(
        'Limite de envios por dia',
        input('dailyLimit', String(v.dailyLimit ?? ''), { inputmode: 'numeric', maxlength: 2 }),
        {
          required: true,
          hint: 'De 1 a 50. Começar baixo protege a reputação do domínio. Vale quando o app passar a enviar para empresas.',
        },
      ),
    ),
    formBox(),
    h(
      'div',
      { class: 'actions-row' },
      h('button', { class: 'btn accent', type: 'submit' }, 'Salvar caixa'),
    ),
  );
  onSubmit(form, async (fd) => {
    const text = await saveMailbox(mailboxFromForm(fd));
    delete slots.box.dataset.dirty;
    s.notes.box = { tone: 'ok', text };
    // O aviso da senha era da caixa de antes (e a senha pode ter sido apagada agora).
    s.notes.pass = null;
    renderMail();
  });
  return card(
    'Caixa de envio',
    {
      desc: 'Servidores da Hostinger já preenchidos. Mudar endereço, servidor, porta ou usuário pede um novo teste; mudar servidor ou usuário pede também a senha de novo.',
      actions: status ? [badge(MAILBOX_STATUS_LABELS[status], STATUS_TONE[status])] : [],
    },
    note(s.notes.box),
    mail.error ? h('div', { class: 'box bad' }, mail.error) : null,
    form,
  );
}

function passCard(s, slots, renderMail) {
  const m = mail.mailbox;
  const secret = mail.secret;
  const desc =
    secret.state === 'set'
      ? `Senha gravada neste computador em ${formatWhen(secret.setAt)}. Trocar a senha desfaz a conferência.`
      : 'A mesma senha que você usa no webmail. Fica só neste computador, protegida pelo Windows: não vai para o claude.ai, para o histórico nem de volta para a tela.';
  if (!mail.ready) return card('Senha da caixa', {}, loading());
  if (!m) return card('Senha da caixa', { desc }, emptyState('Salve a caixa de envio primeiro.'));
  const blocked = helperBlocked();
  if (blocked) return card('Senha da caixa', { desc }, h('div', { class: 'box warn' }, blocked));
  const busy = Boolean(mail.busy);
  const form = h(
    'form',
    { class: 'form', novalidate: true },
    field(
      secret.state === 'set' ? 'Nova senha da caixa' : 'Senha da caixa',
      input('password', '', {
        type: 'password',
        autocomplete: 'off',
        maxlength: 256,
        spellcheck: 'false',
      }),
      { required: true },
    ),
    formBox(),
    h(
      'div',
      { class: 'actions-row' },
      h(
        'button',
        { class: 'btn accent', type: 'submit', 'aria-disabled': busy ? 'true' : null },
        secret.state === 'set' ? 'Trocar senha' : 'Gravar senha',
      ),
      secret.state === 'set'
        ? confirmButton('Apagar a senha deste computador', {
            confirm: 'Apagar a senha gravada? Testar e enviar param até você gravar de novo.',
            yes: 'Apagar a senha',
            onYes: async () => {
              try {
                await forgetPassword();
                s.notes.pass = { tone: 'ok', text: 'Senha apagada deste computador.' };
              } catch (error) {
                s.notes.pass = { tone: 'bad', text: error.message };
              }
              renderMail();
              // O botão sumiu com a senha: o foco vai para o campo de gravar outra.
              slots.pass.querySelector('input[name="password"]')?.focus();
            },
          })
        : null,
    ),
  );
  onSubmit(form, async (fd) => {
    if (mail.busy) return;
    const raw = { password: fd.get('password') ?? '' };
    // Sai da tela na hora: a senha só segue para o auxiliar deste computador.
    form.querySelector('input[name="password"]').value = '';
    delete slots.pass.dataset.dirty;
    try {
      s.notes.pass = { tone: 'ok', text: await savePassword(raw) };
    } catch (error) {
      if (form.isConnected) throw error;
      s.notes.pass = { tone: 'bad', text: error.message };
    }
    renderMail();
  });
  return card(
    'Senha da caixa',
    { desc },
    note(s.notes.pass),
    mail.busy === 'password'
      ? h('p', { class: 'small muted', role: 'status' }, 'Gravando a senha neste computador…')
      : null,
    form,
  );
}

function checkCard(s, renderMail) {
  if (!mail.ready) return card('Conferência', {}, loading());
  const m = mail.mailbox;
  const check = currentCheck(m);
  const issues = m && check ? issuesFor(m, check) : [];
  const blocked = helperBlocked();
  const busy = mail.busy;
  const canCheck = m && !blocked && !busy;
  // Avisos valem para a conexão em que nasceram: trocar servidor, usuário ou senha os desfaz.
  const here = m ? connectionKey(m) : '';
  const keyed = (n) => (n ? { ...n, key: mail.mailbox ? connectionKey(mail.mailbox) : '' } : null);
  const fresh = (n) => (n && n.key === here ? n : null);
  const runCheck = async () => {
    if (!canCheck) return;
    try {
      const result = await checkMailbox();
      s.notes.check = keyed(
        result.stale
          ? {
              tone: 'warn',
              text: 'A caixa mudou enquanto o teste rodava, e o resultado foi descartado. Teste de novo.',
            }
          : result.passed
            ? { tone: 'ok', text: 'Caixa conferida: login e DNS em ordem.' }
            : { tone: 'warn', text: 'A conferência apontou ajustes. Veja cada item abaixo.' },
      );
    } catch (error) {
      s.notes.check = keyed({ tone: 'bad', text: error.message });
    }
    renderMail();
  };
  const blockedTest = testBlocked(m);
  const canTest = !blockedTest && !busy;
  const runTest = async () => {
    if (!canTest) return;
    try {
      const sent = await sendTestToSelf();
      s.notes.test = keyed({
        tone: 'ok',
        text: `E-mail de teste enviado para ${sent.to} às ${new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}. Confira a caixa de entrada (e o spam).`,
      });
    } catch (error) {
      s.notes.test = keyed({ tone: 'bad', text: error.message });
    }
    renderMail();
  };
  const checkHint = !m
    ? 'Salve a caixa de envio primeiro.'
    : blocked ||
      (mail.secret.state !== 'set'
        ? 'Sem a senha, o teste confere só o DNS do domínio, sem login.'
        : 'Vários testes seguidos com a senha errada podem bloquear a conta: o app espera 10 segundos entre um e outro.');
  const recipient = testRecipient(m);
  return card(
    'Conferência',
    {
      desc: check
        ? `Última conferência em ${formatWhen(check.checkedAt)}${check.elsewhere ? ', feita no app instalado' : ''}.`
        : 'Testa o login de envio e de entrada e confere SPF, DKIM e DMARC do domínio no DNS público.',
    },
    note(fresh(s.notes.check)),
    h(
      'div',
      { class: 'actions-row' },
      h(
        'button',
        {
          class: 'btn accent',
          type: 'button',
          'aria-disabled': canCheck ? null : 'true',
          'aria-describedby': 'dica-testar',
          onclick: runCheck,
        },
        'Testar conexão',
      ),
    ),
    h('p', { class: 'small muted', id: 'dica-testar' }, checkHint),
    busy === 'check'
      ? h(
          'p',
          { class: 'box', role: 'status' },
          'Testando a conexão com os servidores de e-mail. Pode levar até 1 minuto.',
        )
      : null,
    check
      ? h(
          'ul',
          { class: 'rows check-list', 'aria-label': 'Resultado da conferência' },
          ITEMS.map((item) => {
            const itemIssues = issues.filter((i) => i.item === item);
            return h(
              'li',
              { class: 'check-item-row' },
              h(
                'div',
                { class: 'check-head' },
                h('strong', {}, MAILBOX_CHECK_LABELS[item]),
                badge(checkLabel(check, item), toneOf(issues, item)),
              ),
              itemIssues.map((issue) =>
                h(
                  'p',
                  { class: 'small' },
                  issue.severity === 'blocking' ? 'Precisa de ajuste: ' : 'Aviso: ',
                  issue.message,
                ),
              ),
            );
          }),
        )
      : m
        ? emptyState(
            'Ainda não há conferência para a caixa como ela está agora.',
            'Clique em Testar conexão.',
          )
        : null,
    check &&
      (check.details.spfRecord || check.details.dmarcRecord || check.details.dkimSelectors?.length)
      ? h(
          'details',
          { class: 'fold' },
          h('summary', {}, 'O que o DNS respondeu'),
          h(
            'dl',
            { class: 'dns-records small' },
            check.details.spfRecord
              ? [h('dt', {}, 'SPF'), h('dd', {}, check.details.spfRecord)]
              : null,
            check.details.dmarcRecord
              ? [h('dt', {}, 'DMARC'), h('dd', {}, check.details.dmarcRecord)]
              : null,
            check.details.dkimSelectors?.length
              ? [
                  h('dt', {}, 'DKIM (seletores)'),
                  h('dd', {}, check.details.dkimSelectors.join(', ')),
                ]
              : null,
          ),
        )
      : null,
    h('h3', { class: 'sub-head' }, 'E-mail de teste'),
    note(fresh(s.notes.test)),
    h(
      'div',
      { class: 'actions-row' },
      h(
        'button',
        {
          class: 'btn',
          type: 'button',
          'aria-disabled': canTest ? null : 'true',
          'aria-describedby': 'dica-teste',
          onclick: runTest,
        },
        'Enviar e-mail de teste para mim',
      ),
    ),
    h(
      'p',
      { class: 'small muted', id: 'dica-teste' },
      blockedTest ||
        (recipient
          ? `Vai só para ${recipient}, no máximo um por minuto. Nenhuma empresa recebe.`
          : ''),
    ),
    busy === 'test'
      ? h('p', { class: 'box', role: 'status' }, 'Enviando o e-mail de teste…')
      : null,
  );
}

// ---------------------------------------------------------------------------------------------
// Quem assina e prévia
// ---------------------------------------------------------------------------------------------

function screen(s, render, slots) {
  const current = senderIdentity();
  const c = current?.content || {};
  const socials = [...(c.socials || [])];
  while (socials.length < MAX_SOCIALS) socials.push({ network: '', url: '', iconUrl: '' });
  const networks = [['', 'Nenhuma'], ...Object.entries(SOCIAL_NETWORK_LABELS)];

  const form = h(
    'form',
    { class: 'form' },
    h(
      'div',
      { class: 'grid-2' },
      field('Seu nome', input('senderName', c.senderName || '', { maxlength: 80 }), {
        required: true,
      }),
      field('Cargo', input('role', c.role || '', { maxlength: 80 }), { required: true }),
      field('Estúdio ou agência', input('studio', c.studio || '', { maxlength: 80 }), {
        required: true,
      }),
      field('Cidade', input('location', c.location || '', { maxlength: 80 })),
      field('E-mail', input('email', c.email || '', { type: 'email', maxlength: 160 }), {
        required: true,
      }),
      field('WhatsApp', input('whatsapp', c.whatsapp || '', { maxlength: 40 })),
      field(
        'Site',
        input('website', c.website || '', { maxlength: 300, placeholder: 'https://' }),
        {
          hint: 'Só https.',
        },
      ),
      field('Cor de destaque', input('accent', c.accent || '#fa4e3e', { maxlength: 7 }), {
        hint: 'Em hex, como #fa4e3e.',
      }),
    ),
    h(
      'fieldset',
      { class: 'fieldset' },
      h('legend', {}, 'Faixa (banner) no topo, opcional'),
      field(
        'Endereço da imagem',
        input('bannerUrl', c.bannerUrl || '', { maxlength: 500, placeholder: 'https://' }),
        {
          hint: 'Imagem já publicada em https (o app não hospeda imagens).',
        },
      ),
      field('Descrição da imagem', input('bannerAlt', c.bannerAlt || '', { maxlength: 160 }), {
        hint: 'Texto alternativo, lido por quem não vê a imagem.',
      }),
    ),
    h(
      'fieldset',
      { class: 'fieldset' },
      h('legend', {}, `Redes (até ${MAX_SOCIALS})`),
      h(
        'p',
        { class: 'small muted' },
        'Cada rede precisa do endereço do perfil e de um ícone já publicado em https (o app não hospeda imagens).',
      ),
      socials.slice(0, MAX_SOCIALS).map((x, i) =>
        h(
          'div',
          { class: 'grid-3' },
          field('Rede', select(`net${i}`, networks, x.network || ''), {
            path: `socials.${i}.network`,
          }),
          field(
            'Endereço do perfil',
            input(`url${i}`, x.url || '', { maxlength: 300, placeholder: 'https://' }),
            {
              path: `socials.${i}.url`,
            },
          ),
          field(
            'Ícone (https)',
            input(`icon${i}`, x.iconUrl || '', { maxlength: 300, placeholder: 'https://' }),
            {
              path: `socials.${i}.iconUrl`,
            },
          ),
        ),
      ),
    ),
    formBox(),
    h(
      'div',
      { class: 'actions-row' },
      h('button', { class: 'btn accent', type: 'submit' }, 'Salvar quem assina'),
    ),
  );
  onSubmit(form, async (fd) => {
    const socialsIn = [];
    for (let i = 0; i < MAX_SOCIALS; i += 1) {
      const network = fd.get(`net${i}`);
      const url = String(fd.get(`url${i}`) || '').trim();
      const iconUrl = String(fd.get(`icon${i}`) || '').trim();
      if (network || url || iconUrl) socialsIn.push({ network, url, iconUrl });
    }
    const v = await saveSenderIdentity({
      senderName: fd.get('senderName'),
      role: fd.get('role'),
      studio: fd.get('studio'),
      location: fd.get('location'),
      website: fd.get('website'),
      whatsapp: fd.get('whatsapp'),
      email: fd.get('email'),
      bannerUrl: fd.get('bannerUrl'),
      bannerAlt: fd.get('bannerAlt'),
      accent: fd.get('accent'),
      socials: socialsIn,
    });
    s.dirty = false;
    s.notice = h('div', { class: 'box ok', role: 'status' }, `Salvo como v${v.version}.`);
    render();
  });

  const policy = footerPolicy();
  // Prévia como primeiro contato: com o rodapé de opt-out e o canal do titular.
  const sample = {
    ...SAMPLE,
    body: withContactFooter(SAMPLE.body, policy, { firstContact: true, awaitingFirstReply: true }),
  };
  const preview = current ? emailPreview(sample, current.content) : null;
  return [
    pageHead({
      title: 'E-mail',
      sub: 'Quem assina, a caixa de envio e como o e-mail fica. Nada desta tela escreve para empresas: o único envio é o teste, sempre para a sua própria caixa. As mensagens aprovadas você copia e envia pela sua caixa.',
    }),
    s.notice,
    card(
      'Quem assina',
      {
        desc: current
          ? `Versão atual: v${current.version}. Salvar cria uma versão nova.`
          : 'Ainda não cadastrado. Sem isto, a prévia do e-mail não aparece nas mensagens.',
      },
      form,
    ),
    slots.box,
    slots.pass,
    slots.check,
    card(
      'Prévia do modelo',
      {
        desc: policy.optOutText
          ? 'Texto de exemplo, com o rodapé de opt-out e o canal do titular quando a mensagem exige.'
          : 'Cadastre a identificação e o opt-out em Conformidade para o rodapé aparecer.',
      },
      preview
        ? h(
            'div',
            { class: 'stack' },
            h('iframe', {
              class: 'email-frame tall',
              sandbox: '',
              title: 'Prévia do e-mail em HTML',
              srcdoc: preview.html,
            }),
            h(
              'details',
              { class: 'fold' },
              h('summary', {}, 'Versão em texto'),
              area('plain', preview.text, { rows: 12, readonly: true }),
            ),
          )
        : emptyState('Sem prévia ainda', 'Salve quem assina para ver o modelo.'),
    ),
    current
      ? versionHistory(
          'Versões de quem assina',
          'Cada versão salva fica guardada.',
          () => versionsOf('estrategia/assinatura/versoes'),
          (v) => `${v.content.senderName} · ${v.content.email}`,
        )
      : null,
  ];
}
