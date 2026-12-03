import { LOSS_REASON_GROUP, LossReason } from '@prospector/contracts';
import { describe, expect, it } from 'vitest';
import {
  NEEDS_CONTACT,
  NEEDS_REPLY,
  approachLearningOf,
  compareRates,
  lossReasonIssues,
  stageAdvanceIssues,
  watchCadenceForDecision,
  type PipelineFacts,
} from '../../src/strategic/index';

// Pipeline pelas decisões comerciais (Parte 15) e leitura dos resultados (Parte 16), sintético.

const NOW = new Date('2026-12-03T12:00:00.000Z');
const facts = (partial: Partial<PipelineFacts> = {}): PipelineFacts => ({
  hasPlan: false,
  outboundAt: [],
  inboundAt: [],
  ...partial,
});

describe('regras de avanço', () => {
  it('mensagem criada não é contato: contatada pede contato feito registrado', () => {
    expect(stageAdvanceIssues('approach_ready', 'contacted', facts({ hasPlan: true }))).toEqual([
      NEEDS_CONTACT,
    ]);
    expect(
      stageAdvanceIssues('approach_ready', 'contacted', facts({ outboundAt: [NOW.toISOString()] })),
    ).toEqual([]);
  });

  it('reunião, proposta e venda ganha pedem resposta da empresa registrada', () => {
    const contacted = facts({ outboundAt: ['2026-11-20T12:00:00.000Z'] });
    for (const to of ['in_conversation', 'meeting', 'proposal', 'negotiation', 'won'] as const) {
      expect(stageAdvanceIssues('contacted', to, contacted)).toEqual([NEEDS_REPLY]);
    }
    const replied = facts({ ...contacted, inboundAt: ['2026-11-22T12:00:00.000Z'] });
    expect(stageAdvanceIssues('contacted', 'won', replied)).toEqual([]);
  });

  it('abordagem preparada pede estratégia gravada', () => {
    expect(stageAdvanceIssues('identified', 'approach_ready', facts())).toHaveLength(1);
    expect(stageAdvanceIssues('identified', 'approach_ready', facts({ hasPlan: true }))).toEqual(
      [],
    );
  });

  it('em etapa aberta, só confere os portões cruzados agora (oportunidade antiga não trava)', () => {
    expect(stageAdvanceIssues('in_conversation', 'meeting', facts())).toEqual([]);
    expect(stageAdvanceIssues('contacted', 'won', facts())).toEqual([NEEDS_REPLY]);
    expect(stageAdvanceIssues('qualified', 'in_conversation', facts())).toEqual([
      NEEDS_CONTACT,
      NEEDS_REPLY,
    ]);
  });

  it('resposta automática não conta como resposta da empresa', () => {
    const at = '2026-11-22T12:00:00.000Z';
    expect(
      stageAdvanceIssues(
        'contacted',
        'in_conversation',
        facts({ outboundAt: [at], inboundAt: [at], automaticAt: [at] }),
      ),
    ).toEqual([NEEDS_REPLY]);
  });

  it('voltar é correção e perder não pede fato de avanço; reabrir confere o destino', () => {
    expect(stageAdvanceIssues('meeting', 'contacted', facts())).toEqual([]);
    expect(stageAdvanceIssues('meeting', 'lost', facts())).toEqual([]);
    expect(stageAdvanceIssues('lost', 'meeting', facts())).toContain(NEEDS_REPLY);
  });
});

describe('motivos de perda', () => {
  const twoContacts = ['2026-11-10T12:00:00.000Z', '2026-11-20T12:00:00.000Z'];

  it('todo motivo da taxonomia tem grupo de aprendizado', () => {
    for (const reason of LossReason.options) expect(LOSS_REASON_GROUP[reason]).toBeTruthy();
    expect(LOSS_REASON_GROUP.no_reply_after_cadence).not.toBe(
      LOSS_REASON_GROUP.declared_no_interest,
    );
  });

  it('motivo é obrigatório e "outro" pede descrição', () => {
    expect(lossReasonIssues(null, '', facts(), NOW)).toHaveLength(1);
    expect(lossReasonIssues('other', ' ', facts(), NOW)).toHaveLength(1);
    expect(lossReasonIssues('other', 'Fechou a empresa (sintético)', facts(), NOW)).toEqual([]);
  });

  it('recusa, orçamento e concorrente pedem a palavra da empresa registrada', () => {
    for (const reason of ['declared_no_interest', 'budget_mismatch', 'competitor_chosen'] as const)
      expect(lossReasonIssues(reason, '', facts({ outboundAt: twoContacts }), NOW)).toHaveLength(1);
    expect(
      lossReasonIssues(
        'declared_no_interest',
        '',
        facts({ outboundAt: twoContacts, inboundAt: ['2026-11-25T12:00:00.000Z'] }),
        NOW,
      ),
    ).toEqual([]);
  });

  it('sem resposta só depois da cadência: dois contatos e o prazo sem resposta', () => {
    expect(
      lossReasonIssues('no_reply_after_cadence', '', facts({ outboundAt: [twoContacts[0]!] }), NOW),
    ).toHaveLength(1);
    expect(
      lossReasonIssues(
        'no_reply_after_cadence',
        '',
        facts({ outboundAt: [twoContacts[0]!, '2026-12-01T12:00:00.000Z'] }),
        NOW,
      )[0],
    ).toContain('espere');
    expect(
      lossReasonIssues(
        'no_reply_after_cadence',
        '',
        facts({ outboundAt: twoContacts, inboundAt: ['2026-11-21T12:00:00.000Z'] }),
        NOW,
      )[0],
    ).toContain('respondeu');
    expect(
      lossReasonIssues('no_reply_after_cadence', '', facts({ outboundAt: twoContacts }), NOW),
    ).toEqual([]);
  });

  it('recusa registrada não vira falta de resposta; resposta automática não é recusa', () => {
    const refusal = '2026-11-12T12:00:00.000Z';
    expect(
      lossReasonIssues(
        'no_reply_after_cadence',
        '',
        facts({ outboundAt: twoContacts, inboundAt: [refusal], refusalAt: [refusal] }),
        NOW,
      )[0],
    ).toContain('recusou');
    const away = '2026-11-21T12:00:00.000Z';
    const autoOnly = facts({ outboundAt: twoContacts, inboundAt: [away], automaticAt: [away] });
    expect(lossReasonIssues('declared_no_interest', '', autoOnly, NOW)).toHaveLength(1);
    expect(lossReasonIssues('no_reply_after_cadence', '', autoOnly, NOW)).toEqual([]);
  });

  it('descartes da análise não pedem contato', () => {
    for (const reason of ['no_fit', 'insufficient_evidence', 'bad_timing'] as const)
      expect(lossReasonIssues(reason, '', facts(), NOW)).toEqual([]);
  });
});

describe('compareRates', () => {
  it('amostra pequena não compara', () => {
    const out = compareRates(
      { label: 'C', trials: 3, successes: 2 },
      { label: 'B', trials: 8, successes: 1 },
    );
    expect(out.verdict).toBe('insufficient');
    expect(out.pValue).toBeNull();
  });

  it('abaixo do mínimo por grupo é observação exploratória, mesmo com diferença grande', () => {
    const out = compareRates(
      { label: 'C', trials: 10, successes: 6 },
      { label: 'B', trials: 10, successes: 1 },
    );
    expect(out.verdict).toBe('exploratory');
    expect(out.message).toContain('exploratória');
    expect(out.message).not.toMatch(/p =/);
  });

  it('com amostra, diferença pequena cabe no acaso e diferença grande aparece com cautela', () => {
    expect(
      compareRates(
        { label: 'C', trials: 40, successes: 8 },
        { label: 'B', trials: 40, successes: 6 },
      ).verdict,
    ).toBe('exploratory');
    const big = compareRates(
      { label: 'C', trials: 60, successes: 24 },
      { label: 'B', trials: 60, successes: 6 },
    );
    expect(big.verdict).toBe('difference');
    expect(big.pValue!).toBeLessThan(0.05);
    expect(big.message).toContain('confirme');
  });
});

describe('monitoramento pela decisão', () => {
  it('cadência pela decisão; não prospectar sai', () => {
    expect(watchCadenceForDecision('prospect_now')).toBe('weekly');
    expect(watchCadenceForDecision('investigate_more')).toBe('weekly');
    expect(watchCadenceForDecision('monitor')).toBe('monthly');
    expect(watchCadenceForDecision('do_not_prospect')).toBeNull();
  });

  it('restrição de comunicação tira da lista; recusa deixa no máximo mensal', () => {
    expect(watchCadenceForDecision('prospect_now', 'communication_restriction')).toBeNull();
    expect(watchCadenceForDecision('prospect_now', 'declared_no_interest')).toBe('monthly');
    expect(watchCadenceForDecision('prospect_now', 'no_fit')).toBe('weekly');
  });
});

describe('aprendizado das abordagens', () => {
  const plan = (opportunityId: string, depth: 'B' | 'C', exploratory = false) => ({
    opportunityId,
    createdAt: '2026-11-01T12:00:00.000Z',
    strategic: { exploratory, depth },
  });

  it('agrupa pela estratégia em vigor e não conta resposta automática', () => {
    const out = approachLearningOf({
      opportunities: [
        { id: 'o1', stage: 'in_conversation' },
        { id: 'o2', stage: 'contacted' },
        { id: 'o3', stage: 'lost', lossCode: 'no_reply_after_cadence' },
        { id: 'o4', stage: 'lost', lossCode: 'declared_no_interest' },
        { id: 'o5', stage: 'lost' },
      ],
      plans: [
        plan('o1', 'C'),
        { ...plan('o1', 'B'), createdAt: '2026-10-01T12:00:00.000Z' },
        plan('o2', 'C'),
        plan('o3', 'B', true),
        plan('o4', 'B', true),
      ],
      interactions: [
        { opportunityId: 'o1', direction: 'outbound' },
        { opportunityId: 'o1', direction: 'inbound', classification: 'interest' },
        { opportunityId: 'o2', direction: 'outbound' },
        { opportunityId: 'o2', direction: 'inbound', classification: 'out_of_office' },
        { opportunityId: 'o3', direction: 'outbound' },
      ],
    });
    const c = out.rows.find((r) => r.key === 'C')!;
    expect(c).toMatchObject({ prepared: 2, contacted: 2, replied: 1, positive: 1 });
    expect(c.label).not.toMatch(/^C /);
    expect(out.rows.find((r) => r.key === 'exploratory')!.prepared).toBe(2);
    const groups = Object.fromEntries(out.losses.map((l) => [l.group, l.count]));
    expect(groups).toMatchObject({ no_reply: 1, rejection: 1, unclassified: 1 });
    expect(out.comparison?.verdict).toBe('insufficient');
  });
});
