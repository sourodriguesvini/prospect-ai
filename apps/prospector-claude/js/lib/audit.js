// Histórico de ações: registro do que você, o Claude e o sistema fizeram. O app só acrescenta;
// nenhuma tela edita ou apaga um registro (o próprio dono pode, pelo armazenamento, mas o app não oferece).
import { newId, nowIso, str } from './dom.js';
import { store, withRetry } from './store.js';

export const ACTORS = { voce: 'Você', claude: 'Claude', sistema: 'Sistema' };

/**
 * Registra uma ação. Falha de gravação não interrompe o que o usuário fez (fica no console);
 * o histórico é registro, não trava.
 */
export async function record(
  action,
  { actor = 'voce', target = '', targetId = '', summary = '' } = {},
) {
  if (!store.db) return;
  const id = newId();
  try {
    await withRetry(() =>
      store.db.doc(`auditoria/${id}`).set({
        at: nowIso(),
        actor: ACTORS[actor] ? actor : 'sistema',
        action: str(action, 80),
        target: str(target, 160),
        targetId: str(targetId, 80),
        summary: str(summary, 400),
      }),
    );
  } catch (error) {
    console.warn('histórico não gravado', error?.code || error);
  }
}

export const ACTION_LABELS = {
  'empresa.criada': 'Empresa cadastrada',
  'empresa.editada': 'Empresa editada',
  'empresa.excluida': 'Empresa excluída',
  'analise.iniciada': 'Investigação iniciada',
  'analise.concluida': 'Dossiê pronto',
  'analise.falhou': 'Investigação falhou',
  'analise.cancelada': 'Investigação cancelada',
  'marca.iniciada': 'Captura da marca iniciada',
  'marca.concluida': 'Auditoria da marca pronta',
  'marca.bloqueada': 'Captura da marca recusada pelo site',
  'marca.falhou': 'Captura ou auditoria da marca falhou',
  'marca.cancelada': 'Captura da marca cancelada',
  'importacao.concluida': 'Dados do Prospector antigo importados',
  'importacao.incompleta': 'Importação do Prospector antigo incompleta',
  'motor.ajustado': 'Ajustes do motor salvos',
  'descoberta.iniciada': 'Pesquisa iniciada no Descobrir',
  'descoberta.concluida': 'Pesquisa concluída',
  'descoberta.falhou': 'Pesquisa falhou',
  'descoberta.cancelada': 'Pesquisa cancelada',
  'encontrada.salva': 'Empresa encontrada salva para depois',
  'encontrada.ignorada': 'Empresa encontrada ignorada',
  'encontrada.reaberta': 'Empresa encontrada voltou para a lista',
  'encontrada.analisada': 'Empresa encontrada levada para análise',
  'monitoramento.criado': 'Monitoramento criado',
  'monitoramento.editado': 'Monitoramento editado',
  'monitoramento.retomado': 'Monitoramento retomado',
  'monitoramento.pausado': 'Monitoramento pausado',
  'monitoramento.arquivado': 'Monitoramento arquivado',
  'oferta.criada': 'Oferta criada',
  'oferta.editada': 'Oferta editada (nova versão)',
  'oferta.ativada': 'Oferta ativada',
  'oferta.rascunho': 'Oferta voltou para rascunho',
  'oferta.arquivada': 'Oferta arquivada',
  'rubrica.salva': 'Rubrica de auditoria salva',
  'score.salvo': 'Modelo de score salvo',
  'icp.criado': 'ICP criado',
  'icp.editado': 'ICP editado (nova versão)',
  'icp.ativado': 'ICP ativado',
  'icp.pausado': 'ICP pausado',
  'icp.arquivado': 'ICP arquivado',
  'icp.reaberto': 'ICP reaberto',
  'voz.salva': 'Voz da agência salva',
  'case.criado': 'Case criado',
  'case.editado': 'Case editado',
  'case.arquivado': 'Case arquivado',
  'lia.salva': 'LIA salva (rascunho)',
  'lia.aprovada': 'LIA aprovada',
  'lia.revogada': 'LIA revogada',
  'optout.salvo': 'Identificação e opt-out salvos',
  'caixa.criada': 'Caixa de envio cadastrada',
  'caixa.editada': 'Caixa de envio editada',
  'caixa.senha': 'Senha da caixa gravada neste computador',
  'caixa.senha-apagada': 'Senha da caixa apagada deste computador',
  'caixa.conferida': 'Caixa de envio conferida',
  'caixa.nao-conferida': 'Conferência da caixa apontou ajustes',
  'caixa.teste-enviado': 'E-mail de teste enviado para a própria caixa',
  'oportunidade.aberta': 'Oportunidade aberta',
  'oportunidade.editada': 'Detalhes da oportunidade salvos',
  'oportunidade.etapa': 'Etapa da oportunidade mudou',
  'oportunidade.encerrada': 'Oportunidade encerrada',
  'oportunidade.reaberta': 'Oportunidade reaberta',
  'abordagem.iniciada': 'Abordagem pedida ao Claude',
  'abordagem.preparada': 'Abordagem preparada (estratégia e rascunho)',
  'abordagem.falhou': 'Abordagem não preparada',
  'abordagem.cancelada': 'Abordagem cancelada',
  'abordagem.descartada': 'Estratégia de abordagem descartada',
  'mensagem.escrita': 'Mensagem escrita por você',
  'mensagem.editada': 'Mensagem editada (nova versão)',
  'mensagem.gerada': 'Mensagem escrita pelo Claude',
  'mensagem.reescrita': 'Mensagem reescrita pelo Claude',
  'mensagem.descartada': 'Mensagem descartada',
  'mensagem.aprovada': 'Mensagem aprovada',
  'aprovacao.revogada': 'Aprovação revogada',
  'contato.registrado': 'Contato feito registrado',
  'resposta.registrada': 'Resposta recebida registrada',
  'resposta.lida': 'Resposta lida pelo Claude',
  'nota.registrada': 'Nota registrada',
  'tarefa.criada': 'Follow-up marcado',
  'tarefa.feita': 'Follow-up feito',
  'tarefa.cancelada': 'Follow-up cancelado',
  'tarefa.remarcada': 'Follow-up remarcado',
  'supressao.criada': 'Empresa em "Não contatar"',
  'supressao.retirada': '"Não contatar" retirado',
  'assinatura.salva': 'Quem assina os e-mails salvo',
  'copiloto.conversa': 'Conversa nova no Copiloto',
  'copiloto.renomeada': 'Conversa do Copiloto renomeada',
  'copiloto.arquivada': 'Conversa do Copiloto arquivada',
  'copiloto.reaberta': 'Conversa do Copiloto reaberta',
  'copiloto.proposta': 'Proposta do Copiloto confirmada',
  'pesquisa-pessoas.criada': 'Pesquisa de pessoas criada',
  'pesquisa-pessoas.alterada': 'Pesquisa de pessoas mudou',
  'pesquisa-pessoas.pausada': 'Pesquisa de pessoas pausada',
  'pesquisa-pessoas.retomada': 'Pesquisa de pessoas retomada',
  'pesquisa-pessoas.cancelada': 'Pesquisa de pessoas cancelada',
  'pesquisa-pessoas.concluida': 'Pesquisa de pessoas concluída',
  'pesquisa-pessoas.falhou': 'Pesquisa de pessoas falhou',
  'pesquisa-pessoas.opt-out': 'Opt-out registrado na pesquisa de pessoas',
  'pesquisa-pessoas.vencidos-apagados': 'Achados com prazo vencido apagados',
  'pesquisa-pessoas.exportada': 'Pesquisa de pessoas exportada (CSV)',
};
