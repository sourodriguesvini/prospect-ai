import {
  APPROACH_DEPTH_LABELS,
  APPROACH_STYLE_LABELS,
  PROSPECT_DECISION_LABELS,
  type ApproachDepth,
  type ApproachObjective,
  type ApproachStrategy,
  type ApproachStyle,
  type ContactObjective,
  type DemandClass,
  type InterlocutorFunction,
  type MarketReach,
  type MessageDensity,
  type ProblemHypothesis,
  type ProspectDecision,
  type StrategicDossier,
  type StrategicWarning,
} from '@prospector/contracts';
import { fold, foldWithMap, originalSlice } from '../commercial/text';
import { AWAITING_REPLY_DAYS } from '../relationship/rules';
import { evidencedOpportunity } from './qualification';

/**
 * Estratégia de abordagem (Partes 12 e 13). A mensagem é consequência de uma decisão: a
 * profundidade depende das evidências (D só com procura declarada atual; C com hipótese
 * sustentada; E com ao menos dois achados confirmados), o primeiro contato nunca apresenta
 * proposta, e sem decisão de prospectar agora o tipo é F (não abordar).
 */

export interface StyleSuggestion {
  style: ApproachStyle;
  density: MessageDensity;
  objective: ContactObjective;
  reason: string;
}

/**
 * Estilo pelo contexto profissional verificável (função do interlocutor, alcance da empresa,
 * demanda e relação anterior), nunca pela personalidade de alguém (Cenário 10).
 */
export function suggestStyle(input: {
  interlocutor: InterlocutorFunction;
  reach: MarketReach;
  demand: DemandClass;
  demandCurrent: boolean;
  priorRelationship: boolean;
}): StyleSuggestion {
  if ((input.demand === 'explicit' && input.demandCurrent) || input.priorRelationship) {
    return {
      style: 'direct',
      density: 'short',
      objective: 'schedule_conversation',
      reason: input.priorRelationship
        ? 'Já existe relação: mensagem curta e clara.'
        : 'Há procura declarada: mensagem curta que mostra a capacidade pertinente e sugere conversa.',
    };
  }
  const small = input.reach === 'local' || input.reach === 'regional' || input.reach === 'state';
  if ((input.interlocutor === 'founder' || input.interlocutor === 'owner') && small) {
    return {
      style: 'informal',
      density: 'short',
      objective: 'get_reply',
      reason:
        'Fundador ou dono de negócio regional decide sozinho: conversa curta, natural e sem formalidade corporativa.',
    };
  }
  if (input.interlocutor === 'technology' || input.interlocutor === 'product') {
    return {
      style: 'technical',
      density: 'contextual',
      objective: 'discover_need',
      reason: 'Interlocutor de produto ou tecnologia: necessidades concretas e especificações.',
    };
  }
  if (
    (input.interlocutor === 'board' ||
      input.interlocutor === 'marketing' ||
      input.interlocutor === 'sales') &&
    (input.reach === 'national' || input.reach === 'international')
  ) {
    return {
      style: 'executive',
      density: 'contextual',
      objective: 'schedule_conversation',
      reason:
        'Diretoria ou gestão de empresa nacional: argumento de negócio com contexto verificável e pedido de conversa.',
    };
  }
  return {
    style: input.demand === 'unknown' ? 'exploratory' : 'consultative',
    density: 'short',
    objective: 'get_reply',
    reason:
      input.demand === 'unknown'
        ? 'Sem sinal de procura: contato leve para descobrir se a hipótese merece conversa.'
        : 'Oportunidade sem procura ativa: observação fundamentada e convite ao aprofundamento.',
  };
}

const STOP_OPT_OUT = 'A empresa pedir para não ser contatada (opt-out imediato).';
const FOLLOW_UP_DEFAULT = `Sem resposta em ${AWAITING_REPLY_DAYS} dias: um único retorno curto, sem pressão.`;

function addOnce(list: readonly string[], item: string, max: number): string[] {
  const has = list.some((x) => fold(x) === fold(item));
  return (has ? [...list] : [...list, item]).slice(0, max);
}

const NEXT_STEP_BY_DECISION: Record<Exclude<ProspectDecision, 'prospect_now'>, string> = {
  investigate_more: 'Pesquisar o que falta confirmar antes de qualquer contato.',
  monitor: 'Acompanhar a empresa e reavaliar quando houver acontecimento relevante.',
  low_priority: 'Deixar em baixa prioridade; reavaliar só se surgir sinal novo.',
  do_not_prospect: 'Não contatar; registrar os motivos do descarte.',
};

export function decideApproach(input: {
  proposed: ApproachStrategy;
  decision: ProspectDecision;
  demand: DemandClass;
  demandCurrent: boolean;
  principal: ProblemHypothesis | null;
  /** Achados do diagnóstico com base confirmada ou declarada. */
  confirmedFindings: number;
  priorRelationship: boolean;
  /** Alcance conferido do mercado (para conferir o estilo pelo contexto). */
  reach?: MarketReach;
}): { approach: ApproachStrategy; warnings: StrategicWarning[] } {
  const warnings: StrategicWarning[] = [];
  const p = input.proposed;
  let approach: ApproachStrategy = {
    ...p,
    stopWhen: addOnce(p.stopWhen, STOP_OPT_OUT, 4),
    followUpWhen: p.followUpWhen.length ? p.followUpWhen : [FOLLOW_UP_DEFAULT],
  };

  if (input.decision !== 'prospect_now') {
    if (p.depth !== 'F') {
      warnings.push({
        code: 'abordagem-nao-agora',
        message: `A abordagem ficou como "${APPROACH_DEPTH_LABELS.F}": a decisão é "${PROSPECT_DECISION_LABELS[input.decision]}".`,
      });
    }
    return {
      approach: {
        ...approach,
        depth: 'F',
        depthReason: `Decisão de continuidade: ${PROSPECT_DECISION_LABELS[input.decision]}.`,
        share: [],
        nextStep: NEXT_STEP_BY_DECISION[input.decision],
      },
      warnings,
    };
  }

  const explicitNow = input.demand === 'explicit' && input.demandCurrent;
  const evidenced = evidencedOpportunity(input.principal);
  let depth: ApproachDepth = p.depth;
  const fallback: ApproachDepth = evidenced ? 'C' : 'B';
  if (depth === 'D' && !explicitNow) depth = fallback;
  if (depth === 'E' && (input.confirmedFindings < 2 || !evidenced)) depth = fallback;
  if (depth === 'C' && !evidenced) depth = 'B';
  if (depth !== p.depth) {
    const reason =
      p.depth === 'D'
        ? 'proposta direta de conversa só com procura declarada atual'
        : p.depth === 'E'
          ? 'diagnóstico resumido pede ao menos dois achados confirmados e hipótese sustentada'
          : 'hipótese de oportunidade pede evidência que a sustente';
    warnings.push({
      code: 'profundidade-ajustada',
      message: `Profundidade ajustada de "${APPROACH_DEPTH_LABELS[p.depth]}" para "${APPROACH_DEPTH_LABELS[depth]}": ${reason}.`,
    });
    approach = {
      ...approach,
      depth,
      depthReason: `Ajustada de "${APPROACH_DEPTH_LABELS[p.depth]}": ${reason}.`,
    };
  }

  if (approach.style === 'direct' && !explicitNow && !input.priorRelationship) {
    warnings.push({
      code: 'estilo-ajustado',
      message: `Estilo "${APPROACH_STYLE_LABELS.direct}" pede procura declarada ou relação anterior; ficou consultivo.`,
    });
    approach = {
      ...approach,
      style: 'consultative',
      styleReason:
        'Sem procura declarada nem relação anterior: observação fundamentada e convite à conversa.',
    };
  }

  // Estilo pelo contexto profissional (Cenário 10): executivo para dono de negócio regional e
  // informal para diretoria de empresa nacional viram a sugestão das regras.
  const reach = input.reach ?? 'unknown';
  const small = reach === 'local' || reach === 'regional' || reach === 'state';
  const large = reach === 'national' || reach === 'international';
  const ownerLike = approach.interlocutor === 'founder' || approach.interlocutor === 'owner';
  const corporate = ['board', 'marketing', 'sales'].includes(approach.interlocutor);
  if (
    (approach.style === 'executive' && small && ownerLike) ||
    (approach.style === 'informal' && large && corporate)
  ) {
    const suggestion = suggestStyle({
      interlocutor: approach.interlocutor,
      reach,
      demand: input.demand,
      demandCurrent: input.demandCurrent,
      priorRelationship: input.priorRelationship,
    });
    if (suggestion.style !== approach.style) {
      warnings.push({
        code: 'estilo-pelo-contexto',
        message: `Estilo "${APPROACH_STYLE_LABELS[approach.style]}" não combina com o contexto; ficou "${APPROACH_STYLE_LABELS[suggestion.style]}": ${continuing(suggestion.reason)}`,
      });
      approach = { ...approach, style: suggestion.style, styleReason: suggestion.reason };
    }
  }

  if (approach.objective === 'present_proposal') {
    warnings.push({
      code: 'objetivo-ajustado',
      message:
        'O primeiro contato não apresenta proposta: a proposta só vem com a necessidade validada em conversa.',
    });
    approach = { ...approach, objective: 'schedule_conversation' };
  }

  return { approach, warnings };
}

// -----------------------------------------------------------------------------
// Do dossiê ao rascunho (Conversas)
// -----------------------------------------------------------------------------

export interface ApproachGate {
  /** Dá para preparar a abordagem com o Claude. */
  allowed: boolean;
  /** A decisão não é prospectar agora, mas quem dirige a agência resolveu abordar mesmo assim. */
  exploratory: boolean;
  /** Profundidade que a mensagem segue; "não abordar" (F) nunca chega a um rascunho. */
  depth: Exclude<ApproachDepth, 'F'> | null;
  /** Objetivo do plano de abordagem, no vocabulário das Conversas. */
  objective: ApproachObjective | null;
  /** Estilo que a mensagem segue (exploratório quando a decisão não é prospectar agora). */
  style: ApproachStyle | null;
  message: string;
}

const sentence = (text: string) => `${text.trim().replace(/[\s.]+$/, '')}.`;
/** Primeira letra minúscula para continuar uma frase (mantém siglas como "CNPJ"). */
const continuing = (text: string) =>
  /^\p{Lu}\p{Ll}/u.test(text) ? text[0]!.toLowerCase() + text.slice(1) : text;

/**
 * O que o dossiê estratégico permite na preparação da abordagem. "Não prospectar" bloqueia; as
 * outras decisões sem "prospectar agora" deixam abordar só de forma exploratória (insight
 * consultivo, sem proposta nem pedido de reunião); "prospectar agora" segue a profundidade e o
 * objetivo que a conferência decidiu.
 */
export function approachGate(
  dossier: Pick<StrategicDossier, 'qualification' | 'approach'>,
): ApproachGate {
  const { decision, reason } = dossier.qualification;
  const blocked = (message: string): ApproachGate => ({
    allowed: false,
    exploratory: false,
    depth: null,
    objective: null,
    style: null,
    message,
  });
  if (decision === 'do_not_prospect') {
    return blocked(
      `O dossiê decidiu não prospectar esta empresa: ${continuing(sentence(reason))} Se algo mudou, investigue de novo.`,
    );
  }
  // Sem caminho de contato legítimo (canal profissional da empresa), nem a exploratória sai.
  const access = dossier.qualification.dimensions.find((d) => d.key === 'accessibility');
  if (access?.level === 'low') {
    return blocked(
      `Falta um canal profissional legítimo para o contato: ${continuing(sentence(access.reason))} Ache o canal profissional da empresa (site, e-mail ou telefone comercial) e investigue de novo.`,
    );
  }
  if (decision !== 'prospect_now') {
    return {
      allowed: true,
      exploratory: true,
      depth: 'B',
      objective: 'conversation',
      style: 'exploratory',
      message: `A decisão do dossiê é "${PROSPECT_DECISION_LABELS[decision]}". Se preparar mesmo assim, a abordagem sai exploratória: uma observação e uma pergunta, sem proposta e sem pedir reunião.`,
    };
  }
  const a = dossier.approach;
  const depth = a.depth === 'F' ? 'B' : a.depth;
  const objective: ApproachObjective =
    depth === 'A'
      ? 'introduction'
      : a.objective === 'schedule_conversation' || a.objective === 'present_proposal'
        ? 'meeting'
        : 'conversation';
  return {
    allowed: true,
    exploratory: false,
    depth,
    objective,
    style: a.style,
    message: `${APPROACH_DEPTH_LABELS[depth]}: ${continuing(sentence(a.depthReason))}`,
  };
}

// -----------------------------------------------------------------------------
// Persuasão ética (Parte 13)
// -----------------------------------------------------------------------------

export interface PersuasionIssue {
  code:
    | 'falsa-urgencia'
    | 'familiaridade-inexistente'
    | 'diagnostico-agressivo'
    | 'promessa-de-resultado'
    | 'prova-social-vaga'
    | 'leitura-emocional'
    | 'vulnerabilidade';
  message: string;
  excerpt: string;
}

// Padrões sobre o texto dobrado (minúsculas, sem acento). Pegam masculino e feminino, "você" e
// "vocês"; são avisos para quem aprova, então preferem avisar a mais.
const ASPECT =
  '(site|logo|logotipo|marca|identidade( visual)?|instagram|perfil|loja|comunicacao|embalagem|embalagens|vitrine|layout|design)';
const HARSH =
  '(horrivel|horriveis|fei[oa]s?|amador(a|es|as)?|ultrapassad[oa]s?|pessim[oa]s?|ruim|ruins|frac[oa]s?|antiquad[oa]s?|datad[oa]s?|defasad[oa]s?|vergonhos[oa]s?|sem (graca|personalidade|profissionalismo))';
const FEELING =
  '(cansad|frustrad|preocupad|estressad|insegur|desesperad|sobrecarregad|perdid|angustiad|desanimad|ansios)';

const RULES: Array<{
  code: PersuasionIssue['code'];
  pattern: RegExp;
  message: string;
  unlessRelationship?: boolean;
}> = [
  {
    code: 'falsa-urgencia',
    pattern:
      /\b(ultima chance|so hoje|somente hoje|apenas hoje|(so|somente|apenas) (esta|nesta|essa) semana|so ate (hoje|amanha|sexta)|urgente|corra|nao perca|antes que (seja tarde|acabe)|vagas limitadas|ultimas vagas|por tempo limitado|oferta (expira|termina)|(seus|os) concorrentes ja (estao|fazem|fizeram|sairam)|enquanto (ha|tem|ainda ha) tempo)\b/,
    message: 'Urgência ou escassez sem fato que a sustente: tire a pressão.',
  },
  {
    code: 'familiaridade-inexistente',
    pattern:
      /\b(como (conversamos|combinamos|falamos|prometido)|conforme (conversamos|conversado|combinado|falamos)|retomando (nossa|o nosso) (conversa|contato|papo)|seguindo (nossa|o nosso) (conversa|contato)|dando continuidade (a|ao) (nossa|nosso) (conversa|contato|papo)|como (voce|voces) (pediu|pediram|solicitou|solicitaram)|lembra de mim|voltando ao nosso papo)\b/,
    message: 'A mensagem finge uma conversa anterior que não existe.',
    unlessRelationship: true,
  },
  {
    code: 'diagnostico-agressivo',
    pattern: new RegExp(
      `\\b((seu|sua|seus|suas|o|a|os|as) ${ASPECT}( de voces| da empresa)? (e|esta|parece|sao|estao|parecem|continua|continuam)( muito| bem| meio| um pouco| totalmente)? ${HARSH}|(voce|voces) (esta|estao) perdendo (dinheiro|vendas|clientes)|(esta|estao) jogando dinheiro fora)\\b`,
    ),
    message: 'Diagnóstico agressivo ou humilhante: descreva a observação com respeito.',
  },
  {
    code: 'promessa-de-resultado',
    pattern:
      /\b(garant(o|imos|ia de) (mais )?(resultado|resultados|aumento|vendas|clientes|retorno|crescimento|faturamento)|(vai|vamos|iremos|vai fazer) (aumentar|dobrar|triplicar|multiplicar) (o |a |os |as |seu |sua |seus |suas )?(faturamento|vendas|lucro|receita|clientes|resultados?)|(aumento|resultado|resultados|retorno|roi) garantidos?)\b/,
    message: 'Promessa de resultado sem evidência: fale em resultado pretendido, não garantido.',
  },
  {
    code: 'prova-social-vaga',
    pattern:
      /\b(milhares de clientes|centenas de (clientes|empresas)|lider de mercado|o melhor do brasil|todos os nossos clientes|nossos clientes|(diversas|varias|muitas|inumeras) empresas (do|de seu|do seu|desse|deste) (setor|segmento|ramo|mercado)|(diversas|varias|muitas) empresas como a (sua|de voces))\b/,
    message: 'Prova social precisa ser verdadeira e citável: use só cases cadastrados.',
  },
  {
    code: 'leitura-emocional',
    pattern: new RegExp(
      `\\b(sei que|imagino que|percebi que|aposto que|deve ser) ((voce|voces) )?((esta|estao|esteja|estejam|anda|andam|ande|andem|se sente|se sentem|fica|ficam) )?((muito|bem|meio|um pouco) )?${FEELING}`,
    ),
    message: 'Não interprete o estado emocional de quem vai ler.',
  },
  {
    code: 'vulnerabilidade',
    pattern:
      /\b((com( a)?|nessa|nesta|diante da|apesar da) (crise|dificuldade|fase dificil|situacao dificil|fase ruim) (que|em que|pela qual) (voce|voces|a empresa) (passa|passam|esta|estao|vive|vivem|atravessa|atravessam)|(sei|imagino|soube|vi) que (a empresa|voce|voces) (esta|estao|anda|andam) (passando por|em|numa|com) (dificuldade|dificuldades|crise|aperto|situacao dificil|dividas)|recuperacao judicial|falencia|demissoes em massa)\b/,
    message: 'Não use dificuldade da empresa ou de alguém como alavanca de venda: tire a menção.',
  },
];

/** Problemas de persuasão antiética na mensagem (avisos para quem aprova; não decide o envio). */
export function persuasionIssues(
  text: string,
  ctx: { priorRelationship: boolean },
): PersuasionIssue[] {
  const folded = foldWithMap(text);
  const issues: PersuasionIssue[] = [];
  for (const rule of RULES) {
    if (rule.unlessRelationship && ctx.priorRelationship) continue;
    const m = rule.pattern.exec(folded.folded);
    if (m) {
      const excerpt = originalSlice(text, folded, m.index, m.index + m[0].length);
      issues.push({ code: rule.code, message: rule.message, excerpt });
    }
  }
  return issues;
}
