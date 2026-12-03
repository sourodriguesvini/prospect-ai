import { StrategicDossier } from '@prospector/contracts';
import { describe, expect, it } from 'vitest';
import {
  challengeHypothesis,
  finalizeStrategic,
  gradeHypothesis,
  pickPrincipal,
  standingIndex,
  suggestStyle,
} from '../../src/strategic';
import {
  CATALOG,
  NOW,
  SYNTHETIC,
  approach,
  competitor,
  dims,
  draft,
  fact,
  hypothesis,
  input,
  seenFact,
} from './fixtures';

/** Os 12 cenários obrigatórios da diretriz (Parte 24), com fixtures sintéticas. */

function finalize(...args: Parameters<typeof input>) {
  const out = finalizeStrategic(input(...args));
  // O resultado sempre respeita o contrato.
  expect(() => StrategicDossier.parse(out)).not.toThrow();
  return out;
}

const codes = (out: StrategicDossier) => out.warnings.map((w) => w.code);

describe('fixtures', () => {
  it('são marcadas como sintéticas', () => {
    expect(SYNTHETIC).toBe(true);
  });
});

describe('Cenário 1 — e-commerce nacional de tecnologia (São Paulo)', () => {
  const national = (competitors = draft().competitors) =>
    draft({
      business: {
        ...draft().business,
        channels: [
          {
            role: 'sales',
            kind: 'own_ecommerce',
            detail: null,
            basis: 'declared',
            evidence: ['E1'],
          },
          {
            role: 'sales',
            kind: 'marketplace',
            detail: null,
            basis: 'confirmed',
            evidence: ['E2'],
          },
          { role: 'delivery', kind: 'carrier', detail: null, basis: 'declared', evidence: ['E1'] },
        ],
      },
      geography: {
        dimensions: [
          { key: 'headquarters', value: 'São Paulo, SP', basis: 'confirmed', evidence: ['E2'] },
          {
            key: 'delivery_coverage',
            value: 'Entrega em todo o Brasil',
            basis: 'declared',
            evidence: ['E1'],
          },
        ],
        reach: 'national',
        presence: 'digital',
        deliveryRadius: null,
        reason: 'Vende pela loja virtual e entrega no país inteiro.',
      },
      competitors,
    });

  it('acusa concorrência limitada à cidade da sede e pede concorrentes digitais', () => {
    const out = finalize({
      draft: national([
        competitor({ name: 'Loja A (sintético)', location: 'São Paulo - SP' }),
        competitor({ name: 'Loja B (sintético)', location: 'Sao Paulo', category: 'regional' }),
      ]),
      standings: [fact('E1', true), fact('E2')],
    });
    expect(out.geography.reach).toBe('national');
    expect(out.geography.presence).toBe('digital');
    expect(codes(out)).toContain('concorrencia-so-na-sede');
    expect(out.toConfirm.join(' ')).toMatch(/outros estados/);
    expect(out.toConfirm.join(' ')).toMatch(/digitais e marketplaces/);
  });

  it('aceita concorrência nacional e digital e escolhe lentes de comércio digital', () => {
    const out = finalize({
      draft: national([
        competitor({ name: 'Loja C (sintético)', location: 'Curitiba, PR', category: 'digital' }),
        competitor({ name: 'Marketplace D (sintético)', location: 'online', category: 'digital' }),
      ]),
      standings: [fact('E1', true), fact('E2')],
    });
    expect(codes(out)).not.toContain('concorrencia-so-na-sede');
    expect(codes(out)).not.toContain('concorrencia-escassa');
    const lenses = out.lenses.map((l) => l.lens);
    expect(lenses).toEqual(
      expect.arrayContaining([
        'competitive_intelligence',
        'digital_commerce',
        'brand_strategy',
        'business_economics',
      ]),
    );
    expect(out.qualification.decision).toBe('prospect_now');
    expect(out.approach.depth).toBe('C');
  });

  it('avisa quando só um concorrente atual tem fonte (achado da E7 em São Paulo)', () => {
    const out = finalize({
      draft: national([
        competitor({
          name: 'Loja E (sintético)',
          location: 'Belo Horizonte, MG',
          category: 'digital',
        }),
      ]),
      standings: [fact('E1', true), fact('E2')],
    });
    const w = out.warnings.find((x) => x.code === 'concorrencia-escassa');
    expect(w?.message).toMatch(/^Só 1 concorrente atual/);
    expect(codes(out)).not.toContain('concorrencia-so-na-sede');
  });

  it('não aceita alcance nacional sem cobertura conferida', () => {
    const d = national();
    const out = finalize({
      draft: { ...d, geography: { ...d.geography, dimensions: [] } },
      standings: [fact('E1', true), fact('E2')],
    });
    expect(out.geography.reach).toBe('unknown');
    expect(codes(out)).toContain('alcance-sem-cobertura');
  });
});

describe('Cenário 2 — loja física de Jaboticabal, entregas regionais, sem e-commerce', () => {
  const regional = draft({
    business: {
      ...draft().business,
      channels: [
        {
          role: 'sales',
          kind: 'physical_store',
          detail: 'Loja no centro',
          basis: 'declared',
          evidence: ['E1'],
        },
        { role: 'sales', kind: 'whatsapp', detail: null, basis: 'declared', evidence: ['E1'] },
        {
          role: 'delivery',
          kind: 'own_logistics',
          detail: 'Entrega própria',
          basis: 'declared',
          evidence: ['E1'],
        },
      ],
    },
    geography: {
      dimensions: [
        { key: 'headquarters', value: 'Jaboticabal, SP', basis: 'confirmed', evidence: ['E2'] },
        {
          key: 'delivery_coverage',
          value: 'Entregas em até 500 km',
          basis: 'declared',
          evidence: ['E1'],
        },
      ],
      reach: 'regional',
      presence: 'hybrid',
      deliveryRadius: { km: 500, kind: 'unknown', basis: 'declared', evidence: ['E1'] },
      reason: 'Loja física com entrega regional.',
    },
    competitors: [
      competitor({
        name: 'Loja Regional (sintético)',
        location: 'Ribeirão Preto, SP',
        category: 'regional',
        overlap: ['products', 'audience', 'regions'],
      }),
      competitor({
        name: 'Loja Online (sintético)',
        location: 'online',
        category: 'digital',
        scenario: 'expansion',
      }),
    ],
    hypotheses: [
      hypothesis({
        id: 'H1',
        area: 'strategy',
        growthKind: 'ecommerce',
        observation: 'Não há canal próprio de transação online identificado.',
        problem: 'Pode haver demanda captável por um canal digital (a investigar).',
        alternatives: [
          { ...hypothesis().alternatives[0]!, title: 'E-commerce próprio' },
          {
            ...hypothesis().alternatives[0]!,
            title: 'Catálogo digital com venda assistida',
            catalogId: 'catalogo-digital',
          },
          {
            ...hypothesis().alternatives[0]!,
            title: 'Nenhum projeto agora',
            catalogId: null,
            noAction: true,
          },
        ],
        viability: {
          items: [
            {
              variable: 'demand',
              status: 'known',
              value: 'Muita gente compraria online',
              basis: 'inferred',
              evidence: [],
            },
            {
              variable: 'freight',
              status: 'to_obtain',
              value: null,
              basis: 'unknown',
              evidence: [],
            },
          ],
          scenarios: [
            {
              condition: 'Se o frete regional couber na margem dos produtos mais vendidos',
              consequence:
                'um catálogo com venda assistida pode ser testado antes de um e-commerce',
            },
          ],
          verdict: 'viable',
        },
      }),
    ],
  });

  const out = finalize({ draft: regional, standings: [fact('E1', true), fact('E2')] });

  it('mantém a operação física pelos canais conferidos', () => {
    expect(out.geography.presence).toBe('physical');
    expect(codes(out)).toContain('presenca-pelos-canais');
  });

  it('alcance nacional dito pela análise vira regional com entrega própria até 500 km', () => {
    const national = finalize({
      draft: {
        ...regional,
        geography: {
          ...regional.geography,
          reach: 'national',
          deliveryRadius: { km: 500, kind: 'declared_radius', basis: 'declared', evidence: ['E1'] },
        },
      },
      standings: [fact('E1', true), fact('E2')],
    });
    expect(national.geography.reach).toBe('regional');
    expect(codes(national)).toContain('alcance-pelo-raio');
    expect(codes(national)).not.toContain('alcance-sem-cobertura');
  });

  it('raio de tipo desconhecido também limita o alcance, e o tipo fica para confirmar', () => {
    const national = finalize({
      draft: { ...regional, geography: { ...regional.geography, reach: 'national' } },
      standings: [fact('E1', true), fact('E2')],
    });
    expect(national.geography.reach).toBe('regional');
    expect(national.toConfirm.join(' ')).toMatch(/500 km/);
  });

  it('com venda digital conferida, o raio da loja não limita o alcance', () => {
    const hybrid = finalize({
      draft: {
        ...regional,
        business: {
          ...regional.business,
          channels: [
            ...regional.business.channels,
            {
              role: 'sales',
              kind: 'own_ecommerce',
              detail: null,
              basis: 'declared',
              evidence: ['E1'],
            },
          ],
        },
        geography: {
          ...regional.geography,
          reach: 'national',
          dimensions: [
            ...regional.geography.dimensions,
            {
              key: 'digital_sales_coverage',
              value: 'Loja virtual entrega no país todo',
              basis: 'declared',
              evidence: ['E1'],
            },
          ],
        },
      },
      standings: [fact('E1', true), fact('E2')],
    });
    expect(hybrid.geography.presence).toBe('hybrid');
    expect(hybrid.geography.reach).toBe('national');
    expect(codes(hybrid)).not.toContain('alcance-pelo-raio');
  });

  it('não recomenda e-commerce automaticamente: viabilidade sem dados vira condicional', () => {
    const h1 = out.hypotheses[0]!;
    expect(h1.outcome).not.toBe('relevant');
    expect(h1.viability.verdict).toBe('conditional');
    expect(h1.viability.items.find((i) => i.variable === 'demand')?.status).toBe('to_obtain');
    expect(codes(out)).toEqual(
      expect.arrayContaining(['valor-sem-fonte', 'viabilidade-sem-dados']),
    );
  });

  it('pede para conferir o raio de 500 km e a concorrência digital de hoje', () => {
    const text = out.toConfirm.join(' ');
    expect(text).toMatch(/500 km/);
    expect(text).toMatch(/concorrentes digitais que já entregam/);
  });

  it('separa a concorrência atual da concorrência num cenário de expansão', () => {
    const current = out.competitors.filter((c) => c.scenario === 'current').map((c) => c.name);
    const expansion = out.competitors.filter((c) => c.scenario === 'expansion').map((c) => c.name);
    expect(current).toEqual(['Loja Regional (sintético)']);
    expect(expansion).toEqual(['Loja Online (sintético)']);
  });
});

describe('Cenário 3 — empresa com marca forte', () => {
  it('não sustenta rebranding sem problema de marca e troca a hipótese principal', () => {
    const out = finalize({
      draft: draft({
        diagnosis: [
          {
            area: 'brand',
            kind: 'strength',
            text: 'Identidade consistente em todos os canais.',
            basis: 'confirmed',
            evidence: ['E1'],
          },
          {
            area: 'technology',
            kind: 'problem',
            text: 'Orçamento só por formulário longo.',
            basis: 'confirmed',
            evidence: ['E2'],
          },
        ],
        hypotheses: [
          hypothesis({ id: 'H1', area: 'brand', growthKind: 'brand', outcome: 'relevant' }),
          hypothesis({ id: 'H2', area: 'technology', outcome: 'conditional', evidence: ['E2'] }),
        ],
        principalId: 'H1',
      }),
    });
    expect(out.hypotheses.find((h) => h.id === 'H1')?.outcome).toBe('validate');
    expect(out.principalId).toBe('H2');
    expect(codes(out)).toContain('principal-ajustada');
  });
});

describe('Cenário 4 — empresa sem oportunidade suficiente', () => {
  it('não inventa problema nem prospecta', () => {
    const out = finalize({
      draft: draft({
        hypotheses: [],
        principalId: null,
        qualification: {
          ...draft().qualification,
          dimensions: dims({
            fit: 'medium',
            relevance: 'low',
            confidence: 'low',
            solution_capacity: 'unknown',
          }),
          decision: 'prospect_now',
        },
      }),
      standings: [seenFact('E1')],
    });
    expect(out.qualification.decision).not.toBe('prospect_now');
    expect(['investigate_more', 'monitor', 'do_not_prospect']).toContain(
      out.qualification.decision,
    );
    expect(out.qualification.demand).toBe('unknown');
    expect(out.approach.depth).toBe('F');
    expect(out.summary.opportunity).toBeNull();
    expect(out.summary.confidence).toBe('low');
  });
});

describe('Cenário 5 — empresa procurando fornecedor', () => {
  const proposed = approach({ depth: 'D', style: 'direct', objective: 'schedule_conversation' });

  it('reconhece demanda explícita atual e permite proposta direta de conversa', () => {
    const out = finalize({
      draft: draft({ approach: proposed }),
      events: [{ type: 'explicit_demand', date: '2026-11-20', verified: true }],
    });
    expect(out.qualification.demand).toBe('explicit');
    expect(out.approach.depth).toBe('D');
    expect(out.approach.style).toBe('direct');
    expect(out.summary.nextAction).toBe('schedule');
  });

  it('procura antiga vira sinal: sem proposta direta', () => {
    const out = finalize({
      draft: draft({ approach: proposed }),
      events: [{ type: 'explicit_demand', date: '2025-05-01', verified: true }],
    });
    expect(out.qualification.demand).toBe('indirect_signal');
    expect(out.approach.depth).toBe('C');
    expect(out.approach.style).toBe('consultative');
  });
});

describe('Cenário 6 — necessidade apenas inferida', () => {
  it('abordagem consultiva, sem afirmar necessidade nem apresentar proposta', () => {
    const out = finalize({
      draft: draft({
        approach: approach({ depth: 'D', style: 'direct', objective: 'present_proposal' }),
      }),
    });
    expect(out.qualification.demand).toBe('inferred');
    expect(out.approach.depth).toBe('C');
    expect(out.approach.style).toBe('consultative');
    expect(out.approach.objective).toBe('schedule_conversation');
    expect(out.approach.stopWhen.join(' ')).toMatch(/opt-out/);
  });
});

describe('Cenário 7 — oportunidade fora das competências', () => {
  it('reconhece a incompatibilidade e sugere parceria, sem prometer competência', () => {
    const out = finalize({
      draft: draft({
        hypotheses: [
          hypothesis({
            area: 'operations',
            problem: 'Estoque controlado em planilhas (hipótese).',
            alternatives: [
              {
                ...hypothesis().alternatives[0]!,
                title: 'ERP sob medida',
                catalogId: 'erp-sob-medida',
              },
            ],
          }),
        ],
      }),
    });
    expect(out.hypotheses[0]!.alternatives[0]!.catalogId).toBeNull();
    expect(out.qualification.outsideCapability?.route).toBe('partner');
    expect(out.qualification.eliminatory.map((h) => h.rule)).toContain('no_compatible_offer');
    expect(out.qualification.decision).toBe('low_priority');
    expect(out.approach.depth).toBe('F');
  });
});

describe('Cenário 8 — concorrência geográfica incorreta', () => {
  it('tira quem só está perto da sede e rebaixa direto sem sobreposição completa', () => {
    const out = finalize({
      draft: draft({
        geography: {
          ...draft().geography,
          dimensions: [
            { key: 'headquarters', value: 'Jaboticabal, SP', basis: 'confirmed', evidence: ['E2'] },
          ],
        },
        competitors: [
          competitor({
            name: 'Vizinha (sintético)',
            location: 'Jaboticabal',
            overlap: ['regions'],
          }),
          competitor({
            name: 'Parcial (sintético)',
            location: 'Bebedouro, SP',
            overlap: ['products', 'regions'],
          }),
          competitor({
            name: 'Real (sintético)',
            location: 'Ribeirão Preto, SP',
            overlap: ['products', 'audience'],
          }),
        ],
      }),
    });
    expect(out.discardedCompetitors.map((c) => c.name)).toEqual(['Vizinha (sintético)']);
    expect(out.competitors.find((c) => c.name === 'Parcial (sintético)')?.category).toBe(
      'indirect',
    );
    expect(out.competitors.find((c) => c.name === 'Real (sintético)')?.category).toBe('direct');
    expect(codes(out)).toEqual(
      expect.arrayContaining(['concorrentes-revistos', 'direto-sem-sobreposicao']),
    );
  });
});

describe('Cenário 9 — hipótese refutada', () => {
  const ctx = {
    index: standingIndex([fact('E1'), fact('E2')]),
    diagnosis: [],
    catalog: CATALOG,
    now: NOW,
  };

  it('rebaixa, preserva o histórico e tira a hipótese da recomendação', () => {
    const graded = gradeHypothesis(hypothesis(), ctx).hypothesis;
    expect(graded.history).toHaveLength(1);
    const refuted = challengeHypothesis(
      graded,
      {
        hypothesisId: 'H1',
        verdict: 'refutes',
        reasons: ['A empresa já tem pedido online em outra página.'],
        counterEvidence: [
          { text: 'Página de pedidos online encontrada.', basis: 'confirmed', evidence: ['E2'] },
        ],
        sellerBias: false,
      },
      ctx,
    ).hypothesis;
    expect(refuted.status).toBe('refuted');
    expect(refuted.outcome).toBe('no_opportunity');
    expect(refuted.history.map((e) => e.by)).toEqual(['analysis', 'review']);
    expect(refuted.history[0]!.outcome).toBe('relevant');
    expect(pickPrincipal([refuted], 'H1')).toBeNull();

    const out = finalize({ draft: draft({ hypotheses: [refuted] }) });
    expect(out.principalId).toBeNull();
    expect(out.qualification.decision).not.toBe('prospect_now');
  });

  it('enfraquecida desce um degrau; viés de quem vende nunca passa como sustentada', () => {
    const weakened = challengeHypothesis(
      hypothesis(),
      {
        hypothesisId: 'H1',
        verdict: 'sustains',
        reasons: ['Evidência resiste.'],
        counterEvidence: [],
        sellerBias: true,
      },
      ctx,
    ).hypothesis;
    expect(weakened.status).toBe('weakened');
    expect(weakened.outcome).toBe('conditional');
  });
});

describe('Cenário 10 — estilos de abordagem diferentes', () => {
  it('fundador de negócio regional e diretor de marketing de empresa nacional recebem estilos distintos', () => {
    const founder = suggestStyle({
      interlocutor: 'founder',
      reach: 'regional',
      demand: 'inferred',
      demandCurrent: false,
      priorRelationship: false,
    });
    const director = suggestStyle({
      interlocutor: 'marketing',
      reach: 'national',
      demand: 'inferred',
      demandCurrent: false,
      priorRelationship: false,
    });
    expect(founder).toMatchObject({ style: 'informal', density: 'short', objective: 'get_reply' });
    expect(director).toMatchObject({
      style: 'executive',
      density: 'contextual',
      objective: 'schedule_conversation',
    });
    expect(founder.reason).not.toEqual(director.reason);
  });

  it('o estilo escolhido pelo modelo fica quando é compatível com o contexto', () => {
    const out = finalize({
      draft: draft({
        approach: approach({ style: 'executive', styleReason: 'Diretoria nacional.' }),
      }),
    });
    expect(out.approach.style).toBe('executive');
  });
});

describe('Cenário 11 — falta de orçamento conhecido', () => {
  it('não trata ausência de dado como ausência de orçamento', () => {
    const out = finalize({
      draft: draft({
        qualification: {
          ...draft().qualification,
          dimensions: dims(
            { fit: 'high', relevance: 'high', solution_capacity: 'high', viability: 'low' },
            { viability: 'Provavelmente não tem orçamento para isso.' },
          ),
          negatives: [{ text: 'A empresa não deve ter verba para um projeto.', evidence: [] }],
          positives: [{ text: 'A empresa quer contratar uma agência.', evidence: [] }],
        },
      }),
    });
    expect(out.qualification.negatives).toHaveLength(0);
    expect(out.qualification.positives).toHaveLength(0);
    expect(out.qualification.unknowns.map((f) => f.text).join(' ')).toMatch(
      /Orçamento desconhecido/,
    );
    expect(out.qualification.dimensions.find((d) => d.key === 'viability')?.level).toBe('unknown');
    expect(out.qualification.decision).toBe('prospect_now');
    expect(codes(out)).toEqual(
      expect.arrayContaining(['orcamento-sem-dado', 'intencao-sem-evidencia']),
    );
  });
});

describe('Cenário 12 — resultado negativo', () => {
  it('registra e explica o descarte sem forçar oferta', () => {
    const out = finalize({
      draft: draft({
        hypotheses: [],
        principalId: null,
        qualification: {
          ...draft().qualification,
          decision: 'do_not_prospect',
          reason: 'Depois da investigação, não há problema que justifique contato.',
          eliminatory: [
            {
              rule: 'no_justification',
              detail: 'Investigação suficiente sem justificativa.',
              source: 'analysis',
            },
          ],
        },
      }),
    });
    expect(out.qualification.decision).toBe('do_not_prospect');
    expect(out.qualification.reason).toMatch(/Não prospectar/);
    expect(out.approach.depth).toBe('F');
    expect(out.summary.nextAction).toBe('discard');
    expect(out.summary.solution).toBeNull();
  });

  it('opt-out do app interrompe qualquer decisão do modelo', () => {
    const out = finalize({
      systemHits: [
        { rule: 'opt_out', detail: 'Pediu para não ser contatada em 10/11.', source: 'system' },
      ],
    });
    expect(out.qualification.decision).toBe('do_not_prospect');
    expect(out.approach.depth).toBe('F');
  });
});
