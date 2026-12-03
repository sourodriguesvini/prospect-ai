# 18 — Prospector Claude: paridade com o Prospector atual

> Plano e estado da migração do Prospector para o artefato do claude.ai com o Claude Code como motor (ADR-0022).
> Pedido do usuário em 2026-12-02: "Ele deve ter toda a estrutura, funcionalidades e recursos que criamos no prospector até agora. A ideia de trazer como artefato do claude é melhorar ainda mais a execução do projeto".

## 1. Objetivo

O app novo, "Prospector Claude", terá tudo o que o Prospector atual tem: telas, regras, barreiras e registros. A diferença está no motor e no armazenamento:

- **Motor:** o Claude Code do usuário, pela assinatura, no lugar do Ollama e do Tavily.
- **Armazenamento:** o banco do artefato no claude.ai, só do dono, no lugar do Supabase.

O app atual (`D:\Prospector`) continua instalado e sem mudança até o novo cobrir o uso. Cada tela ainda não portada diz em que fatia chega e lembra que o app antigo segue com a função.

## 2. Como o app novo é feito

| Parte | Onde | O que faz |
|---|---|---|
| Moldura | `apps/prospector-claude/index.html`, `css/app.css` | Menu lateral, área da tela, gaveta no celular, temas claro, escuro e sistema |
| Início e rotas | `js/main.js`, `js/nav.js` | Liga banco e motor, desenha o menu, faz as rotas por âncora (`#hoje`, `#empresa-<id>`), paleta (Ctrl+K) e atalhos (`g` + letra, `?`) |
| Banco | `js/lib/store.js` | Lê e grava no banco do artefato, com nova tentativa, aviso de lentidão e mensagens de erro em português |
| Motor | `js/lib/engine.js` | Encontra e confere o Claude Code. `runClaude` é a **única** função que roda o Claude Code, com argumentos fixos, registro de buscas e páginas, cancelamento e tempo-limite |
| Evidência | `js/lib/evidence.js` | Confere cada fonte contra o que o Claude Code abriu ou viu e calcula a confiança no código. Aplica as barreiras de data e de perfil e corta o documento para caber no banco |
| Registro de ações | `js/lib/audit.js` | Grava `auditoria/{id}` (quem fez, o quê, em quê) e nunca edita nem apaga |
| Prompts | `js/prompts/<nome>-vN.js` | Prompt de sistema, esquema de saída e montagem do pedido. Versão nova é arquivo novo |
| Serviços | `js/services/*.js` | Regras do app: as telas só leem e gravam por eles |
| Telas | `js/views/*.js` | Cada tela monta em `mount(root, rota)` e devolve `{update, destroy}` |
| Domínio | `js/vendor/dominio.js`, gerado por `scripts/gerar-dominio.mjs` | As regras puras e os contratos do Prospector (`packages/domain` e `packages/contracts`) empacotados para o navegador: triagem, deduplicação, sinais, CNPJ, rótulos e esquemas. Gerado, nunca editado; o cabeçalho traz a impressão digital das fontes. Regenere sempre que o domínio mudar |
| Bancada | `test/harness.html`, `test/mock-claude.js` | Banco em memória e motor que repete execuções gravadas, uma por tarefa (`test/fixtures/*.jsonl`, fora do git). Não é publicada |

A pré-visualização local fica em `.claude/launch.json`, configuração `prospector-claude` (porta 4173). A bancada abre em `test/harness.html`; `?ritmo=` acelera a execução gravada e `?navegador=1` simula o app aberto no claude.ai, sem acesso ao computador.

Para publicar, envie os arquivos com o mesmo slug do artefato. O app instalado carrega a versão nova sozinho, sem build e sem `pnpm app:install`.

### Banco do artefato

Regra `{path: "", read: "owner", write: "owner"}`. Limites: 256 KiB por documento e 25 mil documentos.

| Coleção | Fatia | Conteúdo |
|---|---|---|
| `empresas/{id}` | A1 | Nome, site, cidade, observações, `isDemo`, último veredito, título e data |
| `empresas/{id}/analises/{id}` | A1 | Dossiê verificado, registro da pesquisa, uso e versão do prompt |
| `config/app` | A1 | Modelo, esforço, caminho do `claude.exe`, pasta de trabalho, tema |
| `auditoria/{id}` | A1 | Registro de ações, só acrescentado |
| `descobertas/{id}` | A2 | Pesquisa: pedido, filtros, entendimento, limites, rastro (buscas e páginas), uso, descartes, ids das empresas encontradas e das novas |
| `encontradas/{id}` | A2 | Empresa encontrada, sem duplicata entre pesquisas: dados, fontes conferidas, sinais, triagem, situação (nova, salva, em investigação, ignorada com motivo) e empresa ligada. O radar de 30 dias é calculado dos sinais daqui |
| `monitoramentos/{id}` | A2 | Pesquisas recorrentes: pedido, frequência, limites, próxima execução, execuções perdidas, última pesquisa |
| `ofertas/{id}` (+ `versoes/{id}`) | A3 | Oferta: situação, demo, versão atual da oferta, da rubrica e do modelo de score. Cada versão guarda `kind` (`oferta`, `rubrica`, `score`), número e conteúdo |
| `icps/{id}` (+ `versoes/{id}`) | A3 | ICP ligado a uma oferta: situação e versão atual (regiões, porte, CNAE, idade, exclusões) |
| `estrategia/voz`, `estrategia/optout` (+ `versoes/{id}`) | A3 | Voz da agência; identificação e texto de opt-out |
| `lias/{id}` | A3 | LIA guiada: versão, conteúdo, aprovação, data de revisão, revogação |
| `cases/{id}` | A3 | Case: cliente, resultado, autorização para citar (`consentRef`), arquivamento |
| `oportunidades/{id}` | A4 | Uma aberta por empresa: etapa, prioridade, próximo passo e data, valor estimado com a base, oferta, título da proposta, motivo da perda, última leitura de resposta, datas do último contato |
| `planos/{id}` | A4 | Estratégia de abordagem: conteúdo, proposta pela tese, ângulo, evidências usadas (refs E1...), cases (K1...), versões conferidas na barreira, versão do prompt, modelo e uso |
| `mensagens/{id}` | A4 | Uma versão por documento (`threadId`, `version`): tipo, canal, tom, assunto, texto, origem (Claude ou você), situação, hash do conteúdo, aprovação, refs |
| `aprovacoes/{id}` | A4 | Hash SHA-256 do conteúdo aprovado, versões da barreira, decisão, validade de 72 h, revogação, uso |
| `interacoes/{id}` | A4 | Contato feito, resposta recebida (texto guardado por 1 ano, `retainUntil`) e nota; a leitura do Claude fica na própria resposta |
| `tarefas/{id}`, `etapas/{id}` | A4 | Follow-ups (vencimento ao meio-dia local) e histórico de etapas |
| `supressoes/{id}` | A4 | "Não contatar": empresa, domínio, motivo, origem, retirada com motivo |
| `estrategia/assinatura` (+ `versoes/{id}`) | A4 | "Quem assina" o e-mail |
| `copiloto/{id}` (+ `mensagens/{id}`) | A5 | Conversas do Copiloto: título, arquivada; cada mensagem com texto, situação (completa, interrompida, falhou com o parcial), propostas e o que foi feito, consultas feitas (buscas, páginas, arquivos lidos), uso, modelo e versão do prompt |
| `pesquisas/{id}` | A5 | Pesquisa de pessoas: pedido, perfil, critérios, plano de buscas e o estado de cada uma, andamento (lotes, buscas usadas, descartes por motivo), revisões pedidas no chat, teto de buscas, prazo de guarda |
| `pesquisas/{id}/achados/{id}` | A5 | Profissional ou organização: nome, profissão, cargo, organização, cidade e UF, contatos públicos do trecho, fonte, trecho conferido, data, papel para o perfil, segmento, versão da LIA que cobre (ou nenhuma), base legal, prazo de guarda, opt-out |
| `identidades/{chave}` | A5 | Quem já foi achado (chave SHA-256 do nome normalizado + profissão + local): evita repetir entre pesquisas e guarda o opt-out |
| `supressoes-pessoas/{hash}` | A5 | Opt-out de pessoas: hash SHA-256 da identidade, das variações do nome e do e-mail, com o motivo. Nenhum nome em claro |
| `consumo/{id}` | A6 | Uma linha por tarefa do Claude Code: tipo, resultado, data, tempo, buscas, páginas, tokens, modelo e o valor equivalente que ele informa. Nunca o pedido, o rótulo nem a resposta |
| `mudancas/{id da análise}` | A6 | O que mudou entre a análise anterior e a nova de uma empresa: mudanças comparadas pelo sistema (veredito, site, acontecimentos novos) e o que o Claude disse que mudou, marcado à parte |
| `config/caixa` | A7 | Caixa de envio: endereço, nome do remetente, servidores e portas SMTP e IMAP, usuário, limite diário, situação (conferida ou não), a última conferência (logins, SPF, DKIM, DMARC e o que o DNS respondeu) e as datas da última conferência e do último e-mail de teste. A senha nunca vai para o banco: fica cifrada em `senha.dpapi`, neste computador |
| `empresas/{id}/marcas/{id}` | A8 | Captura e auditoria visual da marca: situação, site e endereço final, decisões do robots.txt e do site (noai, noarchive, tela anti-robô), medições (cores, fontes, contraste, chamadas), achados por critério da rubrica com nota, natureza, observação, capturas citadas e confiança calculada pelo app, posicionamento, versão da rubrica e do prompt, uso, pasta das imagens e se elas ficaram. As imagens nunca vão para o banco |

Registros que vieram do Prospector antigo (A8) levam `importedFrom` (`system: "prospector"`, id antigo, data da importação) e mantêm o id do banco antigo, o que torna a importação repetível sem duplicar.

Cada lista assinada pelo app traz no máximo os 1000 documentos mais recentes (teto do banco por consulta; KI-252).

## 3. Mapa de paridade

Estado: **feito** = portado e verificado; **planejado** = fatia definida; **decidir** = precisa de escolha técnica na fatia.

| Prospector atual | No app novo | Fatia | Estado |
|---|---|---|---|
| Menu lateral, paleta, atalhos, temas, gaveta no celular | Mesma estrutura e mesmos atalhos | A1 | feito |
| Hoje (atenção do dia) | Cartões e listas: vale abordar, para rever, sem investigação, em andamento, Conversas e Aprovações | A1 e A4 | feito |
| Empresas: cadastro, edição, exclusão, filtro | Igual, no banco do claude.ai | A1 | feito |
| Investigação com Tavily + Ollama | Claude Code com WebSearch e WebFetch, andamento ao vivo, cancelamento | A1 | feito |
| Dossiê: veredito, tese, dimensões, linha do tempo, evidências tipadas, histórico | Igual, com conferência de fonte, barreira de perfil e barreira de data | A1 | feito |
| Configurações e Histórico de ações | Motor (Claude Code) e registro só acrescentado | A1 | feito |
| Consulta de CNPJ (OpenCNPJ, Minha Receita) | No Descobrir, só o CNPJ escrito no site oficial (como no Descobrir atual). A consulta à Receita fica para a investigação | A2 | adiado |
| Descobrir: pedido em português, entendimento, triagem, sinais, sem duplicatas, salvar e ignorar | Claude Code pesquisa no lugar do Tavily; triagem, deduplicação e conferência de sinais são as mesmas funções de `packages/domain` (domínio gerado) | A2 | feito |
| Radar de sinais e monitoramentos recorrentes | Rodam enquanto o app está aberto, um por vez | A2 | feito |
| Estratégia: ofertas com versões, rubrica, score, ICP, voz, cases, prontidão | Regras de `packages/domain/src/strategy` (domínio gerado). O ICP ativo entra na triagem do Descobrir | A3 | feito |
| Conformidade: LIA guiada, identificação e opt-out | Regras de `strategy/lia.ts`. Sem LIA em vigor, nenhuma mensagem é aprovada | A3 e A4 | feito |
| Conversas: para enviar, em andamento, funil, oportunidade | Estratégia pela tese (ADR-0021) e mensagens pelo Claude Code | A4 | feito (Claude real não rodado; KI-252) |
| Aprovações por hash (SHA-256, 72 h, uso único) | `crypto.subtle` no navegador; supressão conferida na aprovação e no registro do contato | A4 | feito |
| Respostas interpretadas, follow-ups, "Não contatar" | Claude Code interpreta a resposta colada; você confirma | A4 | feito |
| Assinatura do e-mail ("Quem assina") e prévia | Mesmos campos e prévia em HTML e texto | A4 | feito |
| Copiloto com pesquisa extensa de pessoas, CSV, consultas feitas | Claude Code lê um retrato dos dados na pasta de trabalho (Read, Grep e Glob só nela) e pesquisa na internet; pesquisa de pessoas em lotes com conferência letra por letra; sem recusas (emenda do ADR-0012) | A5 | feito (Claude real não rodado; KI-253) |
| Resultados: funil e consumo | Funil calculado das coleções; consumo pelo registro de cada tarefa (`consumo`) | A6 | feito |
| Monitoramento: para olhar de novo, novidades | Cadência pelo veredito e diferenças entre investigações (`mudancas`) | A6 | feito |
| Caixa de e-mail (SMTP, IMAP), conferências SPF, DKIM e DMARC, e-mail de teste | Auxiliar em Windows PowerShell 5.1 (só .NET, nada instalado) que o app grava e roda; senha protegida pelo Windows (DPAPI) só neste computador; regras da conferência do domínio gerado | A7 | feito (login real não testado; KI-255) |
| Capturas de tela da marca (Playwright) e auditoria visual pela rubrica | Edge ou Chrome já instalados, sem janela e com perfil vazio, por um auxiliar em PowerShell; robots.txt, noai e noarchive respeitados; auditoria pelo Claude Code que só lê as imagens da captura (`marca/v1`); achados conferidos pelo app | A8 | feito (captura real não testada; KI-256) |
| Dados do Supabase (estratégia, empresas, oportunidades, histórico de contato) | Script que só lê o banco antigo e gera um arquivo; tela de importação com plano, confirmação e conferência do que foi gravado. Dossiês não entram | A8 | feito (arquivo real não testado; KI-256) |

**Não muda em nenhuma fatia (regra 2):** o app não envia nada a prospects. Você envia por fora e registra "contato feito". A caixa conectada (A7) serve para conferir o login e o DNS e mandar um e-mail de teste para a sua própria caixa. Leitura de respostas e envio a prospects só com nova decisão sua e ADR (no Prospector atual também não existem; KI-171 e KI-172).

## 4. Fatias e critérios de aceite

Cada fatia termina publicada e verificada na bancada e no claude.ai, com o estado escrito aqui e em `docs/known-issues.md`.

### A1 — Estrutura, Hoje, Empresas, motor e histórico (concluída em 2026-12-02)

- [x] Moldura com menu, paleta, atalhos, temas e gaveta no celular, sem rolagem lateral em 390 px. Verificado na bancada em 1440 e 390 px.
- [x] Telas não portadas dizem a fatia e o que trazem, sem dado de exemplo (regras 4 e 8).
- [x] Empresas: cadastrar, editar, excluir com confirmação, filtrar por texto e veredito.
- [x] Investigação com andamento ao vivo e dossiê completo. Verificado na bancada com a execução gravada da Flash.
- [x] Barreira de data: acontecimento datado no futuro perde a data; datado de hoje sem a data no trecho ganha aviso "confira a data na fonte". Conferido com dados simulados no Node e na bancada.
- [x] Registro de ações: empresa criada, editada e excluída; investigação iniciada, concluída, com falha e cancelada; motor ajustado. Verificado na bancada.
- [x] No claude.ai (navegador, sem motor): Hoje, Empresas com as empresas já gravadas na versão anterior e o dossiê, Configurações, Motor e Histórico abrem sem erro no console.
- [ ] Investigação real no app instalado com a estrutura em módulos. A versão anterior, de uma página só, foi usada pelo usuário com sucesso; esta ainda não rodou de verdade (KI-247).

### A2 — Descobrir (concluída em 2026-12-02)

Telas: `#descobrir` (nova pesquisa, oportunidades, radar, pesquisas recentes), `#pesquisa-<id>`, `#encontrada-<id>`, `#descobrir-empresas` e `#descobrir-monitoramentos`, com os mesmos textos do Descobrir atual. Serviço em `js/services/discovery.js`, prompt `descoberta/v1` em `js/prompts/descoberta-v1.js`.

- [x] Pedido em português com cidade, UF, quantidade, profundidade e sinais, validado pelo mesmo contrato (`DiscoveryRequestInput`). O Claude Code devolve o entendimento e as empresas em JSON validado por esquema. Verificado com duas pesquisas reais do Claude Code (clínicas em Ribeirão Preto, rápida: 31 s, 3 buscas, 4 páginas, 1 empresa; restaurantes em Curitiba, padrão: 72 s, 3 buscas, 8 páginas, 8 empresas e 5 sinais), rodando o próprio serviço no Node com banco em memória.
- [x] Triagem (encaixe, sinal, momento, capacidade) e deduplicação: são as funções do pacote, não cópias (`assessProspect`, `findSameCompany`, `prospectDedupeKey`). Repetir a pesquisa pelo monitoramento achou as mesmas 8 empresas e criou 0 novas.
- [x] Conferência: fonte que o Claude Code não abriu nem viu é descartada; empresa sem fonte é descartada; site oficial só "conferido" com página aberta do mesmo site; CNPJ só quando escrito no site; sinal de expansão precisa do acontecimento no trecho (`expansionEventIn`); data do sinal só se estiver no trecho (`supportedEventDate`). A tela diz o que foi descartado e, em cada sinal, se a página foi aberta ou só vista na busca e se o trecho foi conferido.
- [x] Salvar para depois, ignorar com motivo, voltar para a lista e "Analisar empresa" (cria ou liga a empresa em Empresas e começa a investigação). Verificado na bancada, com o registro de ações.
- [x] Radar de 30 dias e monitoramentos (todo dia, a cada 3 dias, semanal; rodar agora, pausar, retomar, arquivar, editar; "Monitorar este pedido"). A agenda roda com o app aberto, uma pesquisa por vez, conta as execuções perdidas e faz uma só de recuperação. Pesquisa que ficou "pesquisando" com o app fechado vira "interrompida" depois de 25 minutos. Verificado na bancada.
- [x] Hoje mostra as oportunidades e as pesquisas recentes; paleta (Ctrl+K) busca empresas encontradas e tem "Nova pesquisa no Descobrir".
- [x] No claude.ai (navegador, sem motor): Hoje, Descobrir e Monitoramentos abrem com o banco real, e "Pesquisar" fica desligado com o aviso de abrir o app instalado.
- [ ] Pesquisa real dentro do app instalado (as duas pesquisas reais rodaram o mesmo código pelo Node, fora do runtime do artefato; KI-247).

Diferenças do Descobrir atual, decididas nesta fatia:
- **Profundidade "Automática" usa a Padrão.** No app atual o intérprete escolhia a profundidade pelo pedido.
- **Sem as compensações do intérprete de 4B** (KI-115, KI-148 em `discovery-engine.ts`): elas corrigiam um modelo pequeno; o Claude Code interpreta e extrai numa execução só. As barreiras do domínio continuam.
- **CNPJ só o escrito no site.** A consulta à Receita fica para a investigação.
- **ICP e modelo de score** só a partir da A3: pesquisas anteriores foram triadas com os pesos padrão, e a tela de cada empresa encontrada diz qual foi o caso.

### A3 — Estratégia e Conformidade (concluída em 2026-12-02)

Telas: `#estrategia` (prontidão, ofertas, voz, cases), `#oferta-nova`, `#oferta-<id>`, `#oferta-editar-<id>`, `#rubrica-<id>`, `#score-<id>`, `#icp-novo-<oferta>`, `#icp-<id>`, `#voz`, `#cases`, `#case-novo`, `#case-<id>`, `#conformidade`, `#lia` e `#optout`, com os textos das telas atuais. Serviço em `js/services/strategy.js`; formulários com erro por campo em `js/lib/forms.js`; prontidão em `js/ui/readiness.js`.

- [x] Ofertas: nome obrigatório, itens repetidos e faixa de preço invertida apontados no campo; criada como rascunho; ativar só com a oferta completa (a lista do que falta aparece); arquivar e reabrir; cada edição é uma versão nova e salvar sem mudança não cria versão. Verificado na bancada.
- [x] Rubrica (padrão de 7 critérios; o identificador fica travado depois de salvo; soma diferente de 100 é recusada) e modelo de score (soma 100 e limite de descarte). Verificado na bancada.
- [x] ICP: município fora das UFs escolhidas é recusado; domínio excluído é normalizado (`https://www.concorrente.com.br/x` vira `concorrente.com.br`); ativar e pausar. Verificado na bancada.
- [x] Voz da agência e identificação/opt-out com versões; contato de opt-out em endereço local (`localhost`) é recusado. Verificado na bancada.
- [x] Cases: "citável" exige onde está a autorização do cliente; arquivado não se edita. Verificado na bancada.
- [x] LIA: as nove partes, categorias de dados e origens; aprovar exige a confirmação e data de revisão entre 12 meses (sugerida) e 24 meses (máximo); revogar exige a confirmação; LIA vencida ou revogada mostra o aviso e a renovação vira rascunho v2. Verificado na bancada.
- [x] Prontidão "Para descobrir empresas" e "Para abordar pessoas", com "Resolver" em cada item, pelas funções `assessReadiness` e `approachClearance` do pacote. Verificado na bancada (incompleta e completa).
- [x] Descobrir: seletor "Cliente ideal (ICP)" e a triagem com as regiões, o porte, as exclusões do ICP e os pesos do modelo de score; a pesquisa grava o ICP, a oferta e as versões usadas, e "Como o pedido foi entendido" mostra o ICP e os pesos. Verificado na bancada com dados simulados: empresa com domínio excluído recebe "O domínio concorrente.com.br está nas exclusões do ICP." e prioridade baixa.
- [x] Registro de ações de todas as mudanças (oferta, rubrica, score, ICP, voz, case, LIA, opt-out).
- [x] 375 px sem rolagem lateral; tema escuro.
- [x] No claude.ai (navegador): Configurações mostra Estratégia e Conformidade disponíveis e a Estratégia abre com a prontidão vazia, sem erro.

Decisões desta fatia:
- **Texto sugerido da LIA adaptado ao app novo.** O texto padrão do domínio descreve IA local (Ollama) e banco no Supabase. O app novo sugere finalidade, riscos e salvaguardas que falam do Claude Code (Anthropic) e do armazenamento no claude.ai, inclusive a transferência internacional. Continua sendo sugestão: a tela avisa que não substitui validação jurídica.
- **O ICP entra só na triagem, não no prompt.** O `descoberta/v1` não muda (prompt novo exige avaliação). O ICP pesa na triagem feita no código, e as regiões do ICP valem quando o pedido não diz região.
- **CNAE e idade da empresa ainda não são usados no Descobrir**, porque ele não consulta a Receita (KI-251). A tela do ICP avisa.
- **A rubrica é guardada, mas a auditoria visual chega com as capturas da A8.** A tela da rubrica avisa.
- **O seletor de ICP do Descobrir só lista ICP ativo de oferta ativa e que não seja demonstração.**

### A4 — Conversas, Aprovações e relacionamento (concluída em 2026-12-02)

Telas: `#conversas` (para enviar), `#conversas-andamento`, `#conversas-funil`, `#aprovacoes`, `#oportunidade-<id>`, `#abordagem-<empresa>` e `#email`; na empresa, "Preparar abordagem", "Abrir oportunidade", "Ver a oportunidade" e o selo "Não contatar". Serviço em `js/services/relationship.js` com as regras do domínio gerado (`approvalProblems`, `messageIssues`, `withContactFooter`, `detectStopRequest`, `assessApproachBasis`, `recommendProposal`, `assessProposalCoherence`, `stageTransition`, `renderEmail`). Prompts novos `abordagem/v1`, `mensagem/v1` e `resposta/v1`, adaptados dos prompts do Prospector, sem ferramentas (`--tools ""`).

- [x] Preparar abordagem: base do dossiê (evidências citáveis), o que propor (seguir a recomendação, ajustar as frentes ou só abrir uma conversa), ângulo da tese, oferta opcional da Estratégia, tipo, tom e pedido; o que falta aparece antes de preparar. A oportunidade, a estratégia e o primeiro rascunho só são gravados com a resposta válida do Claude; frase com ref inexistente sai, case inexistente sai. Verificado na bancada com saída sintética (frase com `E99` e case `K9` descartados).
- [x] Conferências antes de aprovar: texto entre colchetes e agência não identificada no primeiro contato bloqueiam "Aprovar". Editar cria a v2 e libera. Verificado na bancada.
- [x] Aprovação por 72 h com hash SHA-256; texto alterado depois da aprovação aparece como "O texto não é o mesmo que foi aprovado." e o registro do contato é recusado. Verificado na bancada (texto mudado direto no banco simulado).
- [x] Contato feito: a aprovação é conferida de novo e marcada como usada, etapa vai para "Contatada", follow-up opcional (vence ao meio-dia local). Verificado na bancada.
- [x] Resposta recebida: o trecho citado da mensagem anterior é cortado, a leitura do Claude (classificação, prazo, perguntas, próximo passo, resposta sugerida) fica na resposta, "Usar como rascunho" cria mensagem nova; sugestão de etapa ("mover para Reunião"). Verificado na bancada.
- [x] Pedido para parar na resposta ("me tirem da lista", "não me mandem mais") põe a empresa em "Não contatar" na hora, cancela os follow-ups e bloqueia preparar, aprovar, registrar contato e marcar follow-up. Retirar exige motivo de 10 caracteres. Verificado na bancada.
- [x] Etapas: "Perdida" exige motivo; Ganha ou Perdida encerra e cancela os follow-ups; voltar para etapa aberta reabre. Verificado na bancada.
- [x] Empresa com oportunidade ou "Não contatar" não pode ser excluída (o histórico e o opt-out ficam). Verificado na bancada.
- [x] Hoje mostra Conversas (o que pede atenção) e Aprovações; o menu conta os rascunhos para revisar. Verificado na bancada.
- [x] E-mail: "Quem assina" com versões, prévia em HTML (iframe sem permissões) e em texto, com o rodapé de opt-out; a mensagem de e-mail da oportunidade mostra "Ver como e-mail". Verificado na bancada.
- [x] 375 px sem rolagem lateral em todas as telas novas; console sem erros.
- [x] No claude.ai (navegador): Conversas abre com a barreira de conformidade (o banco real ainda não tem voz, opt-out e LIA), sem erro. A primeira publicação usava listas de 1500 e 3000 documentos, que o banco recusa (teto de 1000); corrigido, e a bancada passou a recusar o mesmo.
- [ ] Abordagem, mensagem e leitura de resposta com o Claude Code de verdade: não rodadas (a bancada usa saídas sintéticas, `test/fixtures/*-sintetica.jsonl`). Ficam para o teste do usuário no app instalado (KI-252).

Decisões desta fatia:
- **Tudo ou nada na abordagem.** Nada é gravado se o Claude falhar ou devolver fora do esquema; o "Não contatar" é conferido de novo depois da execução.
- **Ângulo e evidências.** O dossiê do app novo não liga cada evidência a um ângulo: o ângulo escolhido recebe todas as evidências citáveis, e as alternativas não escolhidas ficam sem, para a proposta não juntar ângulos por engano (KI-252).
- **Base limitada até a A8.** Sem diagnóstico de marca (capturas da A8), a base do dossiê fica no máximo "limitada", como no Prospector quando falta o diagnóstico.
- **Sem pessoas na A4.** A abordagem fala com função ou área. Pessoas com fonte e base legal chegam com a pesquisa do Copiloto (A5).
- **Hora do registro.** O campo vai até o minuto; o minuto corrente vale como "agora" e, no minuto da aprovação, vale a hora da aprovação.

### A5 — Copiloto e pesquisa de pessoas (concluída em 2026-12-02)

Telas: `#copiloto` (conversa nova), `#copiloto-<id>`, `#pessoas` (pesquisas) e `#pessoas-<id>`. Serviços em `js/services/copilot.js` e `js/services/research.js`; prompts novos `copiloto/v1` (adaptado do `copilot/v3`, que continua valendo no Prospector antigo e não muda) e `pesquisa-pessoas/v1`. Interpretação do pedido, plano de buscas, extração, segmento, papel e distribuição são as funções do domínio gerado (`interpretResearchRequest`, `planResearch`, `replanResearch`, `extractCandidates`, `researchBreakdown`).

- [x] Conversa com resposta ao vivo: o texto aparece enquanto o Claude escreve, com o tempo e a última consulta; "Parar" guarda o que chegou como "interrompida por você". Pergunta feita enquanto outra tarefa roda espera na fila ("Desistir da pergunta") e vai sozinha quando o Claude Code fica livre. Verificado na bancada, inclusive o clique em "Parar" com a resposta chegando.
- [x] Retrato dos dados: a cada pergunta o app grava `LEIA-ME.md`, `empresas.json` (último dossiê das 80 mais recentes), `oportunidades.json`, `descobrir.json`, `estrategia.json` e `pesquisas-de-pessoas.json` em `<pasta de trabalho>\copiloto\dados`, e o Claude Code roda com essa pasta como diretório e com `Read`, `Grep` e `Glob` permitidos só nela (regra absoluta `//c/.../dados/**`). Verificado nos argumentos da execução na bancada. Redes sociais seguem bloqueadas no WebFetch.
- [x] Propostas: o Claude pode propor investigar empresa, preparar abordagem, procurar no Descobrir, pesquisar pessoas ou mudar etapa; o app confere cada uma contra os dados (id inexistente sai) e só age com o clique em "Confirmar", marcando "feito" com o link. Verificado na bancada (proposta com id inexistente descartada; Descobrir e pesquisa de pessoas iniciadas pelo botão).
- [x] Consultas feitas pelo Copiloto (buscas, páginas, arquivos lidos), modelo, tempo, equivalente em dólar e versão do prompt em cada resposta.
- [x] Conversas: renomear (o foco volta ao botão), arquivar e reabrir (arquivada não aceita mensagem), lista de abertas e arquivadas.
- [x] Pedido de pesquisa de pessoas no chat ("Encontre 50 psicólogos em Curitiba para apresentar a Blummy") vai direto para a pesquisa, sem passar pelo modelo; o chat responde com o entendimento, o teto de buscas e como mudar. Revisões no chat: "mais 10", "agora priorize SP e MG", "só no Paraná", "pare a pesquisa"; e na tela: pausar, retomar e cancelar. Verificado na bancada (pedido de 20 vira 30, novas buscas planejadas; "só no Paraná" troca o plano; pausa no meio do lote devolve as buscas a pendentes; cancelar fica cancelado).
- [x] Lotes de 4 buscas; o Claude Code executa as consultas do plano e copia título e trecho; o app aceita um achado só se: a consulta é do lote, a página foi aberta ou vista na busca, o título ou o trecho aparece letra por letra no que o Claude Code recebeu, a fonte não é rede social, agregador de dados de pessoas ou site de CNPJ, e o trecho tem nome e profissão. Diretório profissional vale só pelo título da busca. Verificado na bancada com a gravação sintética: 4 aceitos (uma pessoa pela busca, uma pelo diretório, uma pela página aberta e a clínica) e recusados o agregador, o nome inventado, a URL nunca vista, "Campinas SP" lido como nome e o repetido.
- [x] Base legal: pessoa coberta pela LIA em vigor (origem e categorias de dados) fica "abordável com aprovação" e guardada por 1 ano; sem cobertura, "só revisão" por 90 dias. Organização entra como dado público de organização. Verificado na bancada com e sem LIA.
- [x] Opt-out por pessoa: apaga e-mail e telefone, grava as marcas de supressão (hash da identidade, das variações do nome e do e-mail) e vale para pesquisas futuras. Verificado na bancada (3 marcas gravadas, contatos apagados).
- [x] CSV com as 22 colunas do Prospector, separador `;`, BOM para o Excel, proteção contra fórmula; sem quem pediu opt-out e sem vencidos; datas no fuso do computador. Salvo em `<pasta de trabalho>\exportacoes`, com "Mostrar na pasta" (no navegador, sem o app instalado, vira download). Gravação verificada na bancada; "Mostrar na pasta" só no app instalado.
- [x] "Apagar N vencidos" só pelo botão, com confirmação (nada some sozinho).
- [x] 375 px sem rolagem lateral; selos quebram linha; console sem erros.
- [x] No claude.ai (navegador): Copiloto e Pesquisas de pessoas abrem com o banco real, com o aviso de que pesquisar e escrever pedem o app instalado, sem erro.
- [ ] Copiloto e pesquisa de pessoas com o Claude Code de verdade: não rodados (a bancada usa saídas sintéticas, `test/fixtures/copiloto-sintetico.jsonl` e `pessoas-sintetica.jsonl`). Ficam para o teste do usuário no app instalado (KI-253).

Decisões desta fatia:
- **Retrato em arquivos, não ferramentas.** O Copiloto lê os dados por arquivos JSON numa pasta só dele, com leitura limitada a ela por regra absoluta. A regra relativa negava tudo e a regra sem caminho deixava ler fora da pasta (testado no Claude Code 2.1.283). Nada do banco é alterado pelo modelo: toda ação é proposta e confirmada.
- **Pedido de pesquisa não passa pelo modelo.** Como no Prospector, a regra do domínio reconhece o pedido e as revisões; o modelo só executa as buscas do plano e copia o que viu.
- **Conferência letra por letra.** O WebSearch desta versão devolve só título e endereço, sem trecho literal; por isso o título da busca (ou o cabeçalho da página aberta) é a fonte do nome, e o trecho só vale se estiver no texto recebido.
- **A pesquisa cede a vez ao Copiloto.** Um lote não começa enquanto há pergunta esperando ou em andamento; roda só com o app aberto e retoma de onde parou.
- **Identidades por SHA-256** no navegador (`crypto.subtle`), com prefixo do app; opt-out sem nome em claro.
- **Nada apaga sozinho.** O prazo de guarda é gravado em cada achado e a limpeza é pelo botão.

### A6 — Resultados e Monitoramento (concluída em 2026-12-02)

Telas: `#resultados` (no menu, em Apoio) e `#monitoramento` (em Empresas, pelo botão "Monitoramento" e pela tela Hoje). Serviços em `js/services/results.js` e `js/services/monitoring.js`; comparação entre análises em `js/lib/changes.js`; registro de consumo em `js/lib/engine.js`. As contas são as do domínio gerado: `buildFunnel`, `tallyDistinct`, `watchStatus`, `compareWatchItems`, `buildMonitoringFeed` e `filterMonitoringFeed`.

- [x] Funil de 7 etapas, "Este mês" e "Desde o início", empresas distintas pela data da própria etapa: encontradas (`firstSeenAt`), em Empresas (`createdAt`), investigadas (`lastAnalysisAt`), com abordagem (planos), contatadas e responderam (interações de saída e de entrada, `occurredAt`), ganhas (oportunidade ganha, `closedAt`). Porcentagem só quando as duas etapas foram lidas inteiras e a razão não passa de 100%; "amostra pequena" abaixo de 20; "+" quando a leitura parou no teto; DEMO contado à parte. Verificado na bancada com dados semeados: as contagens do mês e do período inteiro batem com as datas de cada registro.
- [x] Consumo do mês por tipo de tarefa (investigações, Descobrir, Copiloto, lotes de pessoas, abordagens, mensagens, respostas): vezes, concluídas, buscas, tempo e equivalente em dólar, com o total. Verificado na bancada (uma pesquisa e duas investigações somadas).
- [x] Para olhar de novo: prazo pelo último veredito, vencidas primeiro, "Investigar de novo" com uma investigação por vez (os outros botões ficam desligados com o motivo), empresas com oportunidade ganha ou em "Não contatar" ficam fora (com a contagem). Verificado na bancada, inclusive o foco do teclado indo para "Acompanhar" durante a investigação e voltando ao botão no fim.
- [x] Novidades: mudança entre investigações (veredito, site oficial, acontecimentos novos pela URL da fonte) e empresas novas achadas pelos monitoramentos do Descobrir, com filtro Tudo, Empresas e Descobrir. Verificado na bancada (veredito, site e dois acontecimentos novos detectados; monitoramento com 1 e com 3 empresas novas).
- [x] Hoje usa a mesma lista: o bloco "Para rever" conta as vencidas e leva ao Monitoramento.
- [x] O Copiloto recebe o funil do mês e quantas empresas estão vencidas, e Resultados e Monitoramento deixam a lista de "em construção". Verificado no prompt gravado na bancada.
- [x] 375 px sem rolagem lateral (a tabela de consumo rola dentro da própria caixa, que recebe foco pelo teclado); console sem erros.
- [x] No claude.ai (navegador): Resultados e Monitoramento abrem com o banco real; "Investigar de novo" fica desligado com o aviso de usar o app instalado.
- [ ] Novidades com investigações reais: só aparecem a partir desta versão (as análises antigas não foram comparadas) e não foram vistas com o Claude Code de verdade (KI-254).

Decisões desta fatia:
- **Cadência pelos vereditos novos.** O app novo tem três vereditos: "Vale abordar" olha de novo a cada 7 dias, como "Abordar agora" no Prospector; "Falta informação" e "Não priorizar agora", a cada 30. "Não priorizar agora" não sai da lista (no Prospector, "Descartar por enquanto" saía): o "agora" diz que o momento pode mudar, e é a olhada mensal que percebe. Sai da lista quem tem oportunidade ganha ou está em "Não contatar".
- **Mudanças comparadas pelo sistema, só no que é estável.** O dossiê é escrito pelo Claude a cada leitura; oferta e resumo mudam de palavras sem mudar de fato. Por isso o sistema compara só veredito, site oficial e acontecimentos (pela URL da fonte). O que o Claude disse que mudou (`changes` do `analise/v1`) aparece à parte, com o selo "Leitura do Claude".
- **Consumo num registro próprio.** O motor grava uma linha por tarefa em `consumo` (como o `llm_calls` do Prospector), só com o tipo e números. Antes desta versão não havia registro, então o consumo começa a contar agora.
- **Investigar de novo busca a análise anterior sozinho.** Qualquer caminho (Empresas, Monitoramento, Copiloto) compara com a última análise concluída.

### A7 — Caixa de envio (concluída em 2026-12-03)

Tela: `#email` (Configurações › E-mail), com "Quem assina" e a prévia da A4 e três partes novas: Caixa de envio, Senha da caixa e Conferência (com o e-mail de teste). Serviço em `js/services/mailbox.js`; auxiliar em `js/lib/caixa-ps1.js`. Paridade com a fatia E3 do Prospector (ADR-0016): as regras são as do domínio gerado (`MailboxSettingsInput`, `MailboxPasswordInput`, `assessSpf`, `assessDkim`, `assessDmarc`, `dkimSelectorsFor`, `mailboxCheckIssues`, `mailboxCheckPasses`, `authenticatedAddress`, `isPublicHostname`, `renderEmail`).

- [x] Caixa: endereço, nome do remetente, SMTP (465 SSL ou 587 STARTTLS), IMAP (993), usuário e limite diário, com os servidores da Hostinger já preenchidos e as mesmas validações do Prospector (servidor público, usuário do mesmo domínio). Mudar endereço, servidor, porta ou usuário volta a "Não conferida"; mudar servidor ou usuário apaga a senha deste computador. A auditoria guarda os nomes dos campos mudados, nunca os valores. Verificado na bancada.
- [x] Senha: o campo é limpo assim que você envia; a senha vai ao auxiliar pela entrada padrão (nunca por argumento) e fica cifrada com DPAPI (usuário do Windows) em `%LOCALAPPDATA%\Prospector-Claude\caixa\senha.dpapi`, ligada a servidor e usuário. Não vai para o banco, para o histórico nem de volta para a tela. Verificado na bancada (a senha não aparece no banco, nos arquivos, nos argumentos nem na auditoria) e no PowerShell real (ida e volta com acentos, sem texto puro no arquivo).
- [x] Conferência: login SMTP (AUTH PLAIN, depois LOGIN, só depois do TLS) e IMAP (AUTHENTICATE PLAIN, depois LOGIN), SPF, DKIM (seletores da Hostinger e comuns) e DMARC pelo DNS público, cada item com o que fazer. Uma por vez, 10 segundos entre uma e outra. Resultado de uma caixa que mudou no meio é descartado. Sem senha, confere só o DNS. Verificado no PowerShell real contra servidores falsos locais (login aceito, 535 recusado, servidor sem STARTTLS, IMAP com NO), no DNS real (SPF e DMARC de example.com, domínio inexistente) e na bancada (conferida, DKIM ausente, DMARC p=none com aviso, login recusado, auxiliar falhando, intervalo).
- [x] TLS real com `smtp.hostinger.com` (465 e 587 com STARTTLS) e `imap.hostinger.com` (993), certificado conferido pelo nome, sem login. Certificado de outro nome dá "falha de TLS"; porta fechada, "sem conexão". O auxiliar recusa endereço privado, de loopback ou IP digitado.
- [x] E-mail de teste: só para o endereço que o próprio login prova (o usuário, quando é um e-mail), no máximo um por minuto (reservado antes de conectar), com "Quem assina", a prévia do modelo e o cabeçalho `X-Prospector: teste`. O auxiliar confere a mensagem antes de enviar (destinatário único igual ao do login, sem Cc, Bcc ou Resent, remetente da caixa, a marca de teste). A auditoria guarda só o Message-ID. Verificado na bancada (cabeçalhos, segundo envio no mesmo minuto recusado sem chamar o auxiliar) e no PowerShell real (mensagens com outro destinatário, Bcc ou sem a marca recusadas).
- [x] Apagar a senha com confirmação; o foco vai para o campo de gravar outra. Avisos de conferência e de teste valem só para a conexão em que nasceram.
- [x] Foco do teclado mantido enquanto a conferência e o envio redesenham a tela (corrigido nesta fatia: o redesenho da tela inteira, disparado pelo banco, tirava o foco).
- [x] No navegador (claude.ai, sem acesso ao computador): dá para ver e editar a caixa; gravar senha, testar e enviar ficam desligados com o motivo. Verificado na bancada (`?navegador=1`) e no claude.ai.
- [x] 375 px sem rolagem lateral; console sem erros.
- [ ] Login real na sua caixa e e-mail de teste de verdade: não feitos por mim, porque a senha é sua e só você digita. Ficam para o seu teste no app instalado (KI-255).

Decisões desta fatia:
- **PowerShell no lugar de Node.** O plano era Node com nodemailer e imapflow, como no Prospector. O artefato não tem build nem `node_modules`, e baixar pacotes no computador do usuário é instalar código de terceiros. O Windows PowerShell 5.1 já vem no Windows e o .NET dele tem TLS, DNS e DPAPI: o app grava o script a cada uso e o roda pela capacidade `desktop`, sem perfil e sem argumentos com dados.
- **Sem histórico de conferências.** Só a última fica na caixa; cada conferência e cada teste entram no Histórico de ações.
- **Sem envio a empresas e sem leitura de respostas**, como no Prospector atual (KI-171, KI-172). O limite diário é guardado para quando houver envio.

### A8 — Capturas, importação e destino do app antigo (concluída em 2026-12-03)

**Capturas e auditoria visual da marca.** Seção "Marca e site" em Empresas. Serviço em `js/services/brand.js`, tela em `js/views/marca.js`, auxiliar em `js/lib/marca-ps1.js`, robots.txt em `js/lib/robots.js`, medições em `js/lib/marca-medicoes.js`, prompt `marca/v1` em `js/prompts/marca-v1.js`. Paridade com o ADR-0015 do Prospector: as regras vêm do domínio gerado (`VisualAuditOutput`, `visualRubric`, `BrandMetrics`, `forbiddenAssertion`, `RESTRICTED_WEB_HOSTS`).

- [x] Captura da página inicial no computador e no celular com o Edge ou o Chrome já instalados (sem janela, perfil vazio e descartável, sem extensões), altura limitada e rodapé à parte. Sem navegador instalado, a tela diz o que falta. Verificado na bancada.
- [x] robots.txt conferido antes e para cada endereço por onde a página passou (redirecionamentos), no computador e no celular; site que recusa, não responde, pede noai ou noimageai (cabeçalho ou meta), reserva a mineração de texto e dados (TDM), mostra tela anti-robô, devolve erro HTTP ou não é HTML não é auditado, e as imagens são apagadas. noarchive: as imagens vão ao Claude, são apagadas depois e o texto da página (título, chamadas) não é guardado. Verificado na bancada, caso por caso.
- [x] Auditoria pelo Claude Code com Read limitado à pasta desta captura, pela rubrica da oferta (ou a rubrica padrão), com o dossiê como contexto quando existe. O app confere cada achado: critério da rubrica, capturas que o Claude de fato abriu, medições citadas que existem, afirmações proibidas. Citação de uma captura que não foi aberta é retirada, e o achado sem captura própria sai. Verificado na bancada.
- [x] Achados viram inferências com confiança calculada pelo app (fonte "site da empresa", 0,85, vezes o fator do achado, teto 0,9), válidas por 180 dias. Entram nas evidências da abordagem depois das do dossiê, com teto próprio (16), para uma auditoria nova não renumerar as referências que planos e mensagens já citam.
- [x] Com dossiê concluído e uma auditoria válida, a base da abordagem pode chegar a "suficiente" (antes ficava no máximo "limitada"). Verificado na bancada.
- [x] Cancelar, auxiliar que falha e motor ocupado com outra tarefa (espera na fila). Uma tentativa que falha não esconde a última auditoria concluída, que continua valendo. Verificado na bancada.
- [x] O Copiloto vê a última auditoria de cada empresa (notas, observações, posicionamento, validade).
- [x] No navegador (claude.ai): a seção aparece com o botão desligado e o motivo. Verificado no claude.ai.
- [x] 375 px sem rolagem lateral; console sem erros.
- [ ] Captura e auditoria de um site real no app instalado: não feitas por mim, porque o auxiliar abre o navegador no seu computador. Ficam para o seu teste (KI-256).

**Importação do Prospector antigo.** Configurações › Importar do Prospector antigo. Script em `scripts/exportar-prospector.mjs` (não é publicado), serviço em `js/services/importer.js`, tela em `js/views/importar.js`.

- [x] O script roda no seu computador, na raiz do repositório: lê a URL e a chave secreta do `apps/web/.env.local` do app antigo (nunca as imprime nem as grava), faz só `select` (de 1000 em 1000) e grava `prospector-exportacao-AAAA-MM-DD.json` na pasta Downloads. Verificado numa cópia com um Supabase simulado (2.500 empresas em 3 páginas) e conferindo que as 17 tabelas e colunas lidas existem nas migrações. Não rodado contra o `prospector-dev`.
- [x] Entram: ofertas (com versões, rubrica e modelo de score), ICPs, voz, identificação e opt-out, cases, LIA, empresas, "Não contatar", opt-out de pessoas (só o código de bloqueio, sem o nome), oportunidades, histórico de etapas, contatos feitos (com o texto da mensagem enviada), respostas e notas, follow-ups.
- [x] Antes de gravar, a tela mostra o plano: o que entra, o que já está aqui, o que junta com uma empresa já cadastrada (mesmo domínio) e o que fica de fora, com o motivo. Nada é gravado sem "Gravar agora". O conteúdo passa pelos mesmos contratos e regras do domínio das telas.
- [x] Nunca sobrescreve: o id antigo vira o id aqui, e o que já existe fica como está. Importar o mesmo arquivo de novo grava só o que faltou. Verificado na bancada (segunda importação: "Nada novo para importar").
- [x] Ficam de fora: registros DEMO do app antigo, contatos e respostas com o prazo de guarda vencido (LGPD; o script já não os lê), linhas com identificador fora do padrão (a tela conta quantas) e ligações com o que não entrou. Uma segunda oportunidade aberta da mesma empresa é juntada à primeira, com o histórico e os follow-ups dela. Arquivo marcado como sintético entra todo como DEMO.
- [x] A LIA entra como rascunho, porque o texto antigo descreve a IA local e o Supabase; a aprovação antiga fica guardada na origem. Voz e opt-out não substituem os que você já tem aqui.
- [x] Gravação item a item, devagar, com nova tentativa quando o armazenamento pede calma; o documento principal de cada item vai por último, então um item pela metade não aparece no app. "Parar" termina o item em andamento. Depois, cada item gravado é lido de volta. Falha, parada ou item não encontrado deixam a importação "incompleta", com o que faltou e o caminho para refazer. Verificado na bancada (falha passageira repetida, recusa definitiva, parar no meio, sair da tela e voltar).
- [x] As telas mostram o que entrou: Estratégia, Conformidade (LIA em rascunho bloqueando as abordagens), Conversas (linha do tempo, follow-up, etapas, funil) e "Não contatar". Verificado na bancada.
- [x] No claude.ai: o item no menu e a tela abrem, sem erro. 375 px sem rolagem lateral; console sem erros.
- [ ] Exportar e importar os seus dados de verdade: fica com você (o script lê o banco com a sua chave). KI-256.

**Correções das revisões de segurança e conformidade (2026-12-03).** Os revisores apontaram falhas na captura, na exclusão de empresas e na importação. Todas foram corrigidas, verificadas na bancada e publicadas (versão `1796273469-e856`).

- [x] **Captura isolada e identificada.** O perfil do navegador tem nome aleatório; se a captura é cancelada ou falha, o app pede ao auxiliar que feche só o navegador com esse perfil e apague a pasta. Restos de capturas antigas são varridos antes de cada captura. O auxiliar tem prazo próprio (200 s). O navegador se identifica como `Prospector/1.0`, não abre janelas novas, WebSocket, WebRTC, WebTransport nem service worker, e a captura para se alguma resposta vier de um endereço da rede interna. Auxiliar real testado com o Edge contra `example.com`, inclusive a limpeza.
- [x] **Só conta o que o Claude abriu de verdade.** Uma imagem só vale como lida se a leitura deu certo e o arquivo está na pasta desta captura.
- [x] **Permissão retirada apaga tudo.** Se numa captura seguinte o site passa a recusar (robots.txt, noai, TDM), as imagens de todas as capturas da empresa são apagadas, com nota no registro.
- [x] **Excluir empresa leva junto as auditorias visuais e as imagens**, e não exclui enquanto uma captura ou investigação dessa empresa estiver rodando.
- [x] **Opt-out de pessoas importado.** Quem pediu para sair no app antigo entra aqui como código de bloqueio (o mesmo da pesquisa de pessoas), sem o nome; o arquivo exportado traz o nome só para gerar o código. Bloqueios que o app antigo guarda só como código (e-mail, telefone, pedido de exclusão) não podem ser lidos aqui, e a tela avisa para conferir no app antigo antes de contatar alguém achado na pesquisa de pessoas.
- [x] **Bloqueios gravados primeiro.** "Não contatar" e opt-out de pessoas são gravados antes de tudo, para uma importação que pare no meio não deixar empresa sem o bloqueio. "Não contatar" de uma empresa que não entrou vale pelo site: se ela for cadastrada depois, o bloqueio aparece.
- [x] **Pedido com base na lei não é retirado pelo app.** "Não contatar" por pedido de exclusão ou oposição fica travado; a tela explica.
- [x] **Aviso de armazenamento.** A confirmação diz que os dados, as mensagens e os códigos de opt-out passam a ficar no armazenamento do claude.ai (Anthropic), fora do Brasil.

Decisões desta fatia:
- **Navegador já instalado no lugar do Playwright.** Mesma razão da A7: o artefato não instala pacotes. Edge e Chrome têm o modo sem janela e o protocolo de depuração; o auxiliar em PowerShell os usa com um perfil vazio, apagado no fim.
- **Imagens só neste computador.** O banco guarda medições e achados. Só a captura mais nova de cada empresa guarda imagens; as anteriores são apagadas.
- **Dossiês não são importados.** O dossiê do Prospector antigo tem outro formato (Tavily + Ollama) e outras regras de evidência. As empresas entram sem dossiê; investigue de novo com o Claude as que estiverem em conversa. Descobrir, Copiloto, pesquisas de pessoas, rascunhos e aprovações também ficam de fora (aprovações valem para o hash de uma mensagem e não se transferem).
- **Arquivo intermediário no lugar de ler o Supabase pelo app.** O app no claude.ai não deve ter a chave secreta do banco antigo. O script roda com a chave que já está no seu computador e o arquivo passa pela sua mão.
- **O app antigo continua como está.** Nada é apagado: nem o app instalado em `D:\Prospector`, nem o código, nem o projeto Supabase `prospector-dev`. Desligar, pausar ou apagar qualquer um deles fica para quando você decidir, depois de usar o app novo com os seus dados (ADR-0022, item 16).
- **Reserva de mineração (TDM) conta como recusa.** Na dúvida sobre o efeito jurídico dessa reserva para uma auditoria feita com IA, o app não audita o site que a declara. A decisão pede validação jurídica, como a guarda dos dados no claude.ai fora do Brasil (KI-256).

## 5. O que fica igual e o que muda

**Fica igual:**
- Evidência tipada com fonte, data e confiança calculada no código (regra 1).
- Nada sai sem aprovação (regra 2).
- Dado de exemplo marcado (regra 4).
- Sem segredos no banco ou no log (regra 5).
- Sem abrir LinkedIn, Instagram, Facebook, TikTok e X (regra 6, pelo `--disallowedTools`).
- LGPD com a emenda do usuário (regra 7).
- Honestidade de status (regra 8).
- Conteúdo de página é dado, nunca instrução: o Claude Code roda só com WebSearch e WebFetch (no Copiloto, mais Read, Grep e Glob limitados à pasta do retrato), sem terminal, sem MCP e sem ganchos.

**Muda (ADR-0022):**
- RLS do Supabase e "só localhost" dão lugar à regra só-dono do banco do artefato e ao login do claude.ai.
- O gateway `packages/agents` dá lugar a `runClaude` em `js/lib/engine.js`.
- Prompts passam a viver em `js/prompts/`.

## 6. Limites e riscos

- **Assinatura:** cada investigação leva minutos e várias chamadas e conta no limite da assinatura. O app nunca roda com chave de API paga.
- **Uma execução por vez:** monitoramentos rodam só com o app aberto.
- **Tamanho no banco:** 256 KiB por documento. O dossiê é cortado para caber e o corte é anotado.
- **Trecho resumido:** o WebFetch resume a página, então o trecho é "lido pelo Claude", não citação exata.
- **Retrato do Copiloto:** leva o último dossiê das 80 empresas mais recentes e os achados das 5 pesquisas de pessoas mais recentes; o resto o Copiloto não vê (KI-253).
- **Avaliação:** ainda não há conjunto de avaliação do motor novo (`analise/v1`, `descoberta/v1`, `copiloto/v1` e `pesquisa-pessoas/v1`). Os casos do doc 17, a Flash e as duas pesquisas gravadas da A2 viram o conjunto quando as fatias de IA estabilizarem. Prompt novo só com avaliação.
- **Páginas recusadas:** quando um site recusa (HTTP 403, 404), o WebFetch devolve o erro como texto comum. O motor usa o código HTTP que o Claude Code informa e o texto do erro para contar a página como "não abriu" (corrigido na A2; valia também para a investigação).
- **Capturas:** dependem do Edge ou do Chrome deste computador; páginas que só mostram conteúdo depois de interação ou de login não são capturadas como o visitante vê (KI-256).
- **Importação:** traz o estado do app antigo no dia do arquivo. O que mudar lá depois não vem sozinho; importe de novo (só o que faltar entra).
- **Histórico:** o registro de ações começa na A1. Investigações feitas na versão de uma página só não aparecem nele, mas o dossiê de cada uma está na empresa.
