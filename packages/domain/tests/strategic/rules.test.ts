import { describe, expect, it } from 'vitest';
import {
  basisCeiling,
  demandClassOf,
  reviewDimensions,
  cityKey,
  daysSince,
  effectiveBasis,
  legacyDimensions,
  legacyRecommendation,
  persuasionIssues,
  presenceFromChannels,
  standingIndex,
} from '../../src/strategic';
import { dims, fact, inference, seenFact } from './fixtures';

describe('base das conclusões', () => {
  const index = standingIndex([fact('E1'), fact('E2', true), inference('E3'), seenFact('E4')]);

  it('limita a base pelo que as evidências sustentam', () => {
    expect(basisCeiling(['E1'], index)).toBe('confirmed');
    expect(basisCeiling(['E2'], index)).toBe('declared');
    expect(basisCeiling(['E3'], index)).toBe('inferred');
    expect(basisCeiling(['E4'], index)).toBe('hypothetical');
    expect(basisCeiling([], index)).toBe('hypothetical');
    expect(basisCeiling(['E9'], index)).toBe('hypothetical');
  });

  it('hipótese não vira fato: o modelo não sobe a própria base', () => {
    expect(effectiveBasis('confirmed', ['E4'], index)).toBe('hypothetical');
    expect(effectiveBasis('confirmed', ['E2'], index)).toBe('declared');
    expect(effectiveBasis('inferred', ['E1'], index)).toBe('inferred');
    expect(effectiveBasis('unknown', ['E1'], index)).toBe('unknown');
  });
});

describe('geografia', () => {
  it('presença sai dos canais de venda com base ao menos declarada', () => {
    expect(
      presenceFromChannels([
        { role: 'sales', kind: 'physical_store', detail: null, basis: 'declared', evidence: [] },
        { role: 'sales', kind: 'own_ecommerce', detail: null, basis: 'hypothetical', evidence: [] },
      ]),
    ).toBe('physical');
    expect(presenceFromChannels([])).toBeNull();
  });

  it('reconhece a cidade da sede em formatos diferentes', () => {
    expect(cityKey('São Paulo, SP')).toBe('sao paulo');
    expect(cityKey('Jaboticabal - SP')).toBe('jaboticabal');
    expect(cityKey('Ribeirão Preto SP')).toBe('ribeirao preto');
    expect(cityKey('Mogi-Guaçu, SP')).toBe('mogi-guacu');
    expect(cityKey(null)).toBeNull();
  });
});

describe('datas', () => {
  it('conta dias a partir do primeiro dia do período', () => {
    expect(daysSince('2026-11-20', '2026-12-03')).toBe(13);
    expect(daysSince('2026-11', '2026-12-03')).toBe(32);
    expect(daysSince(null, '2026-12-03')).toBeNull();
  });
});

describe('persuasão ética', () => {
  it('aponta urgência falsa, familiaridade inventada, promessa e diagnóstico agressivo', () => {
    const issues = persuasionIssues(
      'Como conversamos, seu site é amador e garantimos aumento de vendas. Última chance!',
      { priorRelationship: false },
    );
    expect(issues.map((i) => i.code)).toEqual(
      expect.arrayContaining([
        'falsa-urgencia',
        'familiaridade-inexistente',
        'diagnostico-agressivo',
        'promessa-de-resultado',
      ]),
    );
    expect(issues.find((i) => i.code === 'falsa-urgencia')?.excerpt).toBe('Última chance');
  });

  it('com relação anterior, retomar a conversa não é familiaridade inventada', () => {
    expect(
      persuasionIssues('Como conversamos na feira, segue o material.', { priorRelationship: true }),
    ).toEqual([]);
  });

  it.each([
    ['falsa-urgencia', 'A proposta vale só esta semana.'],
    ['falsa-urgencia', 'Seus concorrentes já estão fazendo isso.'],
    ['familiaridade-inexistente', 'Dando continuidade ao nosso contato, segue a ideia.'],
    ['familiaridade-inexistente', 'Conforme conversado, mando os detalhes.'],
    ['diagnostico-agressivo', 'Sua marca está ultrapassada.'],
    ['diagnostico-agressivo', 'O site de vocês é amador.'],
    ['diagnostico-agressivo', 'As embalagens parecem muito datadas.'],
    ['promessa-de-resultado', 'Resultados garantidos em três meses.'],
    ['promessa-de-resultado', 'Garantimos mais vendas.'],
    ['promessa-de-resultado', 'Vamos aumentar seu faturamento.'],
    ['prova-social-vaga', 'Nossos clientes adoram o resultado.'],
    ['prova-social-vaga', 'Diversas empresas do setor já usam.'],
    ['leitura-emocional', 'Imagino que vocês estejam sobrecarregados.'],
    ['vulnerabilidade', 'Com a crise que vocês passam, vale rever a marca.'],
    ['vulnerabilidade', 'Soube que a empresa está passando por dificuldades.'],
  ] as const)('%s: "%s"', (code, text) => {
    expect(persuasionIssues(text, { priorRelationship: false }).map((i) => i.code)).toContain(code);
  });

  it('mensagem respeitosa passa sem aviso', () => {
    expect(
      persuasionIssues(
        'Vi que vocês abriram a segunda loja. Faz sentido conversarmos 20 minutos?',
        {
          priorRelationship: false,
        },
      ),
    ).toEqual([]);
  });
});

describe('compatibilidade com a tese antiga', () => {
  it('mapeia decisão e dimensões', () => {
    expect(legacyRecommendation('prospect_now')).toBe('approach');
    expect(legacyRecommendation('investigate_more')).toBe('deepen_research');
    expect(legacyRecommendation('monitor')).toBe('deprioritize');
    const legacy = legacyDimensions(
      dims({ fit: 'high', solution_capacity: 'low', confidence: 'medium' }),
    );
    expect(legacy.commercial_fit.level).toBe('low');
    expect(legacy.evidence_quality.level).toBe('medium');
    expect(Object.keys(legacy)).toHaveLength(6);
  });
});

describe('qualificação conferida', () => {
  it('nível alto sem evidência citada fica médio (o esforço não entra)', () => {
    const index = standingIndex([fact('E1')]);
    const input = dims({ fit: 'high', solution_capacity: 'high', effort: 'high' }).map((d) =>
      d.key === 'fit' ? { ...d, evidence: ['E1'] } : d,
    );
    const out = reviewDimensions(input, index);
    const level = (key: string) => out.dimensions.find((d) => d.key === key)!.level;
    expect(level('fit')).toBe('high');
    expect(level('solution_capacity')).toBe('medium');
    expect(level('effort')).toBe('high');
    expect(out.warnings.map((w) => w.code)).toContain('dimensao-sem-evidencia');
  });

  it('sinal indireto só com fonte conferida', () => {
    const event = { type: 'hiring' as const, date: '2026-11-01' };
    expect(
      demandClassOf({
        events: [{ ...event, verified: false }],
        hasOpportunity: false,
        today: '2026-12-03',
      }).demand,
    ).not.toBe('indirect_signal');
    expect(
      demandClassOf({
        events: [{ ...event, verified: true }],
        hasOpportunity: false,
        today: '2026-12-03',
      }).demand,
    ).toBe('indirect_signal');
  });
});
