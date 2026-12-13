/** The cost estimate: a figure only from a stated price, never $0 for an unknown one. */
import { describe, expect, it } from 'vitest';
import { ANTHROPIC, CATALOG, costOf, estimate, formatCost, formatDollars, GOOGLE, OPENAI, priceLine, roundWords, sentWords, TOKENS_PER_WORD, wordCount } from '../src';

const opus = ANTHROPIC.models[0]!;
const gpt = OPENAI.models[0]!;
const gemini = GOOGLE.models[0]!; // no sourced price: stays null

describe('the catalog prices', () => {
  it('prices the OpenAI models from a stated source and date', () => {
    const [big, mini] = OPENAI.models;
    expect(big!.price).toMatchObject({ input_per_mtok: 5, output_per_mtok: 30 });
    expect(mini!.price).toMatchObject({ input_per_mtok: 0.75, output_per_mtok: 4.5 });
    for (const m of OPENAI.models) expect(m.price!.source).toMatch(/OpenAI.*read \d{4}-\d{2}-\d{2}/);
    for (const m of OPENAI.models) expect(m.price!.source).toContain('https://developers.openai.com/api/docs/pricing');
    // the long-prompt price step must stay visible next to the figure it limits
    expect(OPENAI.models.find((m) => m.id === 'gpt-5.5')!.price!.source).toContain('272K');
    expect(costOf({ inputTokens: 1_000_000, outputTokens: 1_000_000 }, big!)).toBe(35);
    expect(priceLine(mini!)).toBe('$0.75 per million tokens sent, $4.5 per million in replies.');
  });

  it('never lists a zero or an unsourced price: a price is positive with a source, or null', () => {
    for (const service of Object.values(CATALOG)) {
      for (const m of service!.models) {
        if (m.price === null) continue;
        expect(m.price.input_per_mtok).toBeGreaterThan(0);
        expect(m.price.output_per_mtok).toBeGreaterThan(0);
        expect(m.price.source.trim()).not.toBe('');
      }
    }
  });
});

describe('estimate', () => {
  it('prices tokens, or words at about 1.3 tokens each, on the model', () => {
    expect(costOf({ inputTokens: 1_000_000, outputTokens: 1_000_000 }, opus)).toBe(24);
    expect(costOf({ inputWords: 1_000_000 }, opus)).toBeCloseTo(4 * TOKENS_PER_WORD);
    expect(estimate({ inputWords: 10_000, outputTokens: 500 }, opus)).toEqual({ words: 10_000, cost: (10_000 * 1.3 * 4 + 500 * 20) / 1e6 });
  });

  it('says "cost not estimated" for a model without a price, never $0', () => {
    expect(costOf({ inputWords: 1000 }, gemini)).toBeNull();
    expect(formatCost(null)).toBe('cost not estimated');
    expect(sentWords({ words: 81_200, replyWords: 300, model: gemini })).toBe('Sent about 81,000 words (cost not estimated)');
    expect(priceLine(gemini)).toMatch(/No price is known/);
    expect(priceLine(opus)).toBe('$4 per million tokens sent, $20 per million in replies.');
  });

  it('rounds for a person: words to the thousand, dollars to two significant figures', () => {
    expect(roundWords(91_600)).toBe('92,000');
    expect([0.4812, 2.31, 13.4, 0.01234, 0, 9.96, 0.0996].map(formatDollars)).toEqual(['$0.48', '$2.3', '$13', '$0.012', '$0', '$10', '$0.10']);
    expect(wordCount('  three  little words\n')).toBe(3);
  });
});
