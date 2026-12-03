import { StrategicDossier, type HypothesisChallenge } from '@prospector/contracts';
import { describe, expect, it } from 'vitest';
import { finalizeStrategic, reviewStrategic } from '../../src/strategic/dossier';
import { approach, draft, fact, hypothesis, input } from './fixtures';

// Revisão adversarial (Parte 7, passo 10) sobre dossiês sintéticos.

const first = finalizeStrategic(
  input({
    draft: draft({
      hypotheses: [
        hypothesis({ id: 'H1', impact: 'high' }),
        hypothesis({
          id: 'H2',
          impact: 'medium',
          problem: 'Comunicação não acompanha a nova unidade (sintético).',
        }),
      ],
      principalId: 'H1',
      approach: approach({ depth: 'C' }),
    }),
  }),
);
const rest = () => {
  const { draft: _draft, ...ctx } = input();
  return ctx;
};
const against = {
  text: 'Canal encontrado (sintético).',
  basis: 'confirmed' as const,
  evidence: ['E1'],
};
const challenge = (partial: Partial<HypothesisChallenge>): HypothesisChallenge => ({
  hypothesisId: 'H1',
  verdict: 'sustains',
  reasons: ['A evidência resiste à revisão.'],
  counterEvidence: [],
  sellerBias: false,
  ...partial,
});

describe('conferência idempotente', () => {
  it('rodar as regras de novo sobre o resultado não muda a conclusão nem repete avisos', () => {
    const again = finalizeStrategic({ ...input(), draft: first });
    expect(again.hypotheses).toEqual(first.hypotheses);
    expect(again.principalId).toBe(first.principalId);
    expect(again.qualification).toEqual(first.qualification);
    expect(again.approach).toEqual(first.approach);
    expect(again.summary).toEqual(first.summary);
    expect(again.warnings).toEqual(first.warnings);
  });
});

describe('reviewStrategic', () => {
  it('sem objeção, nada muda além do histórico da hipótese revisada', () => {
    const out = reviewStrategic({ ...rest(), dossier: first, challenges: [challenge({})] });
    expect(() => StrategicDossier.parse(out)).not.toThrow();
    const h1 = out.hypotheses.find((h) => h.id === 'H1')!;
    expect(h1.status).toBe('supported');
    expect(h1.history.at(-1)!.by).toBe('review');
    expect(out.qualification.decision).toBe(first.qualification.decision);
  });

  it('principal refutada sai da recomendação e a decisão não sobe', () => {
    const out = reviewStrategic({
      ...rest(),
      dossier: first,
      challenges: [
        challenge({
          verdict: 'refutes',
          reasons: ['A empresa já tem o canal que a hipótese diz faltar.'],
          counterEvidence: [
            { text: 'Canal encontrado (sintético).', basis: 'confirmed', evidence: ['E1'] },
          ],
        }),
      ],
    });
    expect(() => StrategicDossier.parse(out)).not.toThrow();
    const h1 = out.hypotheses.find((h) => h.id === 'H1')!;
    expect(h1.status).toBe('refuted');
    expect(h1.outcome).toBe('no_opportunity');
    expect(out.principalId).not.toBe('H1');
    const codes = out.warnings.map((w) => w.code);
    expect(codes).toContain('revisao-ajustou');
    expect(codes).toContain('principal-ajustada');
    expect(codes.indexOf('revisao-ajustou')).toBeLessThan(codes.indexOf('principal-ajustada'));
    const rank = ['do_not_prospect', 'low_priority', 'monitor', 'investigate_more', 'prospect_now'];
    expect(rank.indexOf(out.qualification.decision)).toBeLessThanOrEqual(
      rank.indexOf(first.qualification.decision),
    );
  });

  it('todas refutadas: sem principal, sem oportunidade no resumo e sem contato', () => {
    const out = reviewStrategic({
      ...rest(),
      dossier: first,
      challenges: [
        challenge({ verdict: 'refutes', counterEvidence: [against] }),
        challenge({ hypothesisId: 'H2', verdict: 'refutes', counterEvidence: [against] }),
      ],
    });
    expect(out.principalId).toBeNull();
    expect(out.summary.opportunity).toBeNull();
    expect(out.summary.solution).toBeNull();
    expect(out.summary.confidence).toBe('low');
    expect(out.qualification.decision).not.toBe('prospect_now');
    expect(out.summary.nextAction).not.toBe('contact');
  });

  it('refutar sem contraevidência sustentada só enfraquece', () => {
    const out = reviewStrategic({
      ...rest(),
      dossier: first,
      challenges: [
        challenge({ verdict: 'refutes' }),
        challenge({
          hypothesisId: 'H2',
          verdict: 'refutes',
          counterEvidence: [{ text: 'Palpite do revisor.', basis: 'hypothetical', evidence: [] }],
        }),
      ],
    });
    for (const h of out.hypotheses) expect(h.status).toBe('weakened');
    expect(out.hypotheses[0]!.history.at(-1)!.reason).toContain('só enfraquece');
  });

  it('principal trocada: resumo, argumento e o que dizer saem do texto da anterior', () => {
    expect(first.summary.opportunity).toBe(draft().summary.opportunity);
    const out = reviewStrategic({
      ...rest(),
      dossier: first,
      challenges: [challenge({ verdict: 'refutes', counterEvidence: [against] })],
    });
    const principal = out.hypotheses.find((h) => h.id === out.principalId);
    if (principal) {
      expect(out.summary.opportunity).toBe(principal.problem);
      expect(out.summary.evidence).toBe(principal.observation);
    } else {
      expect(out.summary.opportunity).toBeNull();
    }
    expect(out.summary.solution).toBeNull();
    expect(out.summary.howToApproach).toBeNull();
    expect(out.approach.argument).toBeNull();
    expect(out.approach.share).toEqual([]);
    // Idempotente: conferir de novo não muda nada.
    const again = finalizeStrategic({ ...input(), draft: out });
    expect(again.summary).toEqual(out.summary);
    expect(again.approach).toEqual(out.approach);
  });

  it('hipótese sem veredito da revisão gera aviso; contraevidência nova não se perde', () => {
    const full = finalizeStrategic(
      input({
        draft: draft({
          hypotheses: [
            hypothesis({
              id: 'H1',
              counterEvidence: Array.from({ length: 6 }, (_, i) => ({
                text: `Antiga ${i + 1} (sintético).`,
                basis: 'inferred' as const,
                evidence: ['E3'],
              })),
            }),
            hypothesis({ id: 'H2' }),
          ],
          principalId: 'H1',
        }),
      }),
    );
    const out = reviewStrategic({
      ...rest(),
      dossier: full,
      challenges: [challenge({ verdict: 'weakens', counterEvidence: [against] })],
    });
    expect(out.warnings.map((w) => w.code)).toContain('revisao-sem-veredito');
    const h1 = out.hypotheses.find((h) => h.id === 'H1')!;
    expect(h1.counterEvidence).toHaveLength(6);
    expect(h1.counterEvidence.at(-1)!.text).toBe(against.text);
  });

  it('a confiança do resumo tem teto calculado pelo app', () => {
    const noFacts = finalizeStrategic(
      input({
        standings: [],
        draft: draft({ summary: { ...draft().summary, confidence: 'high' } }),
      }),
    );
    expect(noFacts.summary.confidence).toBe('low');
  });

  it('viés de quem vende enfraquece mesmo quando o revisor sustenta', () => {
    const out = reviewStrategic({
      ...rest(),
      dossier: first,
      challenges: [challenge({ sellerBias: true })],
    });
    const h1 = out.hypotheses.find((h) => h.id === 'H1')!;
    expect(h1.status).toBe('weakened');
  });

  it('hipótese inexistente é ignorada com aviso', () => {
    const out = reviewStrategic({
      ...rest(),
      dossier: first,
      challenges: [challenge({ hypothesisId: 'H9', verdict: 'refutes' })],
    });
    expect(out.hypotheses).toEqual(first.hypotheses);
    expect(out.warnings.map((w) => w.code)).toContain('revisao-sem-hipotese');
  });

  it('base da contraevidência também fica limitada pelas evidências conferidas', () => {
    const out = reviewStrategic({
      ...rest(),
      standings: [fact('E1', true)],
      dossier: first,
      challenges: [
        challenge({
          verdict: 'weakens',
          counterEvidence: [
            { text: 'Site próprio diz o contrário.', basis: 'confirmed', evidence: ['E1'] },
          ],
        }),
      ],
    });
    const h1 = out.hypotheses.find((h) => h.id === 'H1')!;
    expect(h1.counterEvidence.at(-1)!.basis).toBe('declared');
  });
});
