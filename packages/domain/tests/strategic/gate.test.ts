import type { ProspectDecision } from '@prospector/contracts';
import { describe, expect, it } from 'vitest';
import { approachGate, decideApproach, finalizeStrategic } from '../../src/strategic/index';
import { approach, dims, draft, hypothesis, input } from './fixtures';

// Do dossiê estratégico ao rascunho da abordagem (Conversas), sobre dossiês sintéticos.

const qualification = (decision: ProspectDecision) => ({
  ...draft().qualification,
  decision,
  reason: 'Motivo sintético da decisão',
});

describe('approachGate', () => {
  it('não prospectar bloqueia a preparação e diz o motivo', () => {
    const gate = approachGate({
      qualification: qualification('do_not_prospect'),
      approach: approach({ depth: 'F' }),
    });
    expect(gate.allowed).toBe(false);
    expect(gate.depth).toBeNull();
    expect(gate.message).toContain('empresa: motivo sintético da decisão.');
  });

  it.each(['investigate_more', 'monitor', 'low_priority'] as const)(
    '%s deixa abordar só de forma exploratória',
    (decision) => {
      const gate = approachGate({
        qualification: qualification(decision),
        approach: approach({ depth: 'F' }),
      });
      expect(gate).toMatchObject({
        allowed: true,
        exploratory: true,
        depth: 'B',
        objective: 'conversation',
      });
    },
  );

  it('prospectar agora segue a profundidade e o objetivo da conferência', () => {
    const now = qualification('prospect_now');
    expect(
      approachGate({
        qualification: now,
        approach: approach({ depth: 'C', objective: 'schedule_conversation' }),
      }),
    ).toMatchObject({ allowed: true, exploratory: false, depth: 'C', objective: 'meeting' });
    expect(
      approachGate({
        qualification: now,
        approach: approach({ depth: 'A', objective: 'get_reply' }),
      }).objective,
    ).toBe('introduction');
    expect(
      approachGate({
        qualification: now,
        approach: approach({ depth: 'B', objective: 'discover_need' }),
      }).objective,
    ).toBe('conversation');
  });

  it('sem caminho de contato legítimo, nem a exploratória sai', () => {
    for (const decision of ['prospect_now', 'monitor'] as const) {
      const gate = approachGate({
        qualification: {
          ...qualification(decision),
          dimensions: dims(
            { accessibility: 'low' },
            { accessibility: 'Só há o celular pessoal da dona' },
          ),
        },
        approach: approach({ depth: 'C' }),
      });
      expect(gate.allowed).toBe(false);
      expect(gate.message).toContain('canal profissional');
    }
  });

  it('o estilo vem do gate: exploratório fora de prospectar agora, o da conferência dentro', () => {
    expect(
      approachGate({ qualification: qualification('monitor'), approach: approach() }).style,
    ).toBe('exploratory');
    expect(
      approachGate({
        qualification: qualification('prospect_now'),
        approach: approach({ style: 'technical' }),
      }).style,
    ).toBe('technical');
  });

  it('o dossiê conferido nunca leva "não abordar" a um rascunho', () => {
    const out = finalizeStrategic(input());
    const gate = approachGate(out);
    if (out.qualification.decision === 'prospect_now') expect(gate.depth).not.toBe('F');
    else expect(gate.exploratory || !gate.allowed).toBe(true);
  });
});

describe('estilo pelo contexto (Cenário 10)', () => {
  const base = {
    decision: 'prospect_now' as const,
    demand: 'inferred' as const,
    demandCurrent: false,
    principal: hypothesis({ basis: 'declared', outcome: 'relevant' }),
    confirmedFindings: 2,
    priorRelationship: false,
  };

  it('executivo para dono de negócio regional vira informal', () => {
    const out = decideApproach({
      ...base,
      reach: 'regional',
      proposed: approach({ interlocutor: 'owner', style: 'executive' }),
    });
    expect(out.approach.style).toBe('informal');
    expect(out.warnings.map((w) => w.code)).toContain('estilo-pelo-contexto');
  });

  it('informal para diretoria nacional vira executivo; estilo compatível fica', () => {
    expect(
      decideApproach({
        ...base,
        reach: 'national',
        proposed: approach({ interlocutor: 'board', style: 'informal' }),
      }).approach.style,
    ).toBe('executive');
    expect(
      decideApproach({
        ...base,
        reach: 'regional',
        proposed: approach({ interlocutor: 'owner', style: 'consultative' }),
      }).approach.style,
    ).toBe('consultative');
  });
});
