/**
 * Regras de negócio puras (sem IO, relógio ou acaso: datas e "hoje" chegam por parâmetro).
 * F2: estratégia — ofertas, rubrica, modelo de score, ICP, cases, LIA e prontidão.
 * F3a: Evidence Ledger — validação de claims, confiança, atualidade e fontes.
 * M2: empresas — registro da Receita transformado em fatos com trecho verificável.
 * F4: descoberta — hosts, nomes, deduplicação, sinais e triagem `discovery-triage/v1`.
 * Relacionamento (ADR-0014): opt-out, aprovação de uso, base da abordagem e atenção.
 * E-mail (ADR-0016): modelo `email-layout/v1`, imagens da assinatura, portfólio por serviço e
 *   conferência da caixa.
 * Módulo 02: investigação — páginas, medições da marca, verificação, qualificação e mudanças.
 * Motor comercial (diretriz 2026-11-26): perfis, catálogo, acontecimentos, fontes, linha do tempo
 *   e tese de compatibilidade.
 * Pesquisa extensa do Copiloto (Partes 6.3 a 6.5): pedido, plano por região e extração literal.
 * Evolução estratégica (doc 19): base das conclusões, geografia e concorrência, hipóteses,
 *   viabilidade, qualificação em 8 dimensões, decisão de continuidade e estratégia de abordagem.
 */
export * from './commercial';
export * from './company/cnpj-in-text';
export * from './company/registry';
export * from './evidence';
export * from './intelligence';
export * from './investigation';
export * from './relationship/email-image';
export * from './relationship/email-layout';
export * from './relationship/mailbox';
export * from './monitoring';
export * from './relationship/rules';
export * from './strategy/drafts';
export * from './strategy/lia';
export * from './strategy/readiness';
export * from './strategy/rules';
export * from './discovery';
export * from './research';
export * from './strategic';
