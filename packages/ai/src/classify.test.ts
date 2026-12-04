import { describe, expect, it } from 'vitest';
import {
  CLASSIFIER_SYSTEM_PROMPT_TR,
  MIN_CONFIDENCE_TO_DROP,
  buildClassifierUserPrompt,
  classificationSchema,
  estimateClassifyCostUsd,
  needsHumanTriage,
  shouldDrop,
  summaryLensesFor,
  type Classification,
} from './classify.js';

function c(over: Partial<Classification> = {}): Classification {
  return {
    audience: 'none',
    topics: [],
    sectors: [],
    licenses: [],
    practiceRelevant: false,
    urgency: 'info',
    effectiveFrom: null,
    confidence: 95,
    reasonTr: 'Atama kararı.',
    ...over,
  };
}

describe('shouldDrop', () => {
  it('drops a document confidently judged irrelevant', () => {
    // Appointments and tender notices are most of the Gazette by volume and
    // concern nobody here; dropping them is what keeps the model bill
    // proportional to the news rather than to the page count.
    expect(shouldDrop(c({ audience: 'none', confidence: 95 }))).toBe(true);
  });

  it('keeps an irrelevant-looking document the classifier is unsure about', () => {
    // The asymmetry is deliberate. Wrongly dropping means a client never hears
    // about a rule that binds them - silent, and the worst failure this system
    // has. Wrongly keeping costs a few cents and a moment of a lawyer's time.
    expect(shouldDrop(c({ audience: 'none', confidence: 40 }))).toBe(false);
  });

  /**
   * The gap this closes: a change to civil procedure concerns no founder and no
   * fund, came back `none`, and was dropped - so a litigator never heard about
   * the rules of their own cases.
   */
  it('keeps a document that concerns no business client but matters to legal practice', () => {
    expect(shouldDrop(c({ audience: 'none', practiceRelevant: true, confidence: 99 }))).toBe(false);
  });

  it('never drops a document judged relevant, however unsure', () => {
    expect(shouldDrop(c({ audience: 'both', confidence: 10 }))).toBe(false);
    expect(shouldDrop(c({ audience: 'investor', confidence: 99 }))).toBe(false);
  });
});

describe('summaryLensesFor', () => {
  it('writes a practice-only document up once, for the lawyer', () => {
    expect(summaryLensesFor({ audience: 'none', practiceRelevant: true })).toEqual(['practice']);
  });

  it('keeps the client lenses for documents that concern clients', () => {
    expect(summaryLensesFor({ audience: 'both', practiceRelevant: true })).toEqual(['entrepreneur', 'investor']);
    expect(summaryLensesFor({ audience: 'investor', practiceRelevant: false })).toEqual(['investor']);
  });

  it('has nothing to write for a document that concerns nobody', () => {
    expect(summaryLensesFor({ audience: 'none', practiceRelevant: false })).toEqual([]);
  });
});

describe('needsHumanTriage', () => {
  it('flags low confidence for a person to look at', () => {
    expect(needsHumanTriage(c({ confidence: MIN_CONFIDENCE_TO_DROP - 1 }))).toBe(true);
  });

  it('leaves confident verdicts alone', () => {
    expect(needsHumanTriage(c({ confidence: MIN_CONFIDENCE_TO_DROP }))).toBe(false);
  });
});

describe('classifier prompt', () => {
  it('tells the model that a wrong "none" is the costly mistake', () => {
    // Without this the model optimises for looking decisive, and quietly drops
    // things.
    expect(CLASSIFIER_SYSTEM_PROMPT_TR).toContain('Şüphedeysen ilgili say');
    expect(CLASSIFIER_SYSTEM_PROMPT_TR).toContain('hiç haberdar olmaması');
  });

  it('gives concrete examples of what to drop', () => {
    expect(CLASSIFIER_SYSTEM_PROMPT_TR).toContain('Atama, görevden alma');
    expect(CLASSIFIER_SYSTEM_PROMPT_TR).toContain('İhale ve artırma ilanları');
  });

  it('sends an excerpt rather than the whole document', () => {
    // The nature of an instrument is clear from its heading and first articles;
    // sending the full text would multiply the cost of the cheap step for nothing.
    const prompt = buildClassifierUserPrompt({
      sourceNameTr: 'Resmî Gazete',
      title: 'Test',
      docType: 'YÖNETMELİK',
      bodyText: 'x'.repeat(20_000),
    });
    expect(prompt.length).toBeLessThan(5000);
  });
});

describe('classificationSchema', () => {
  it('rejects an out-of-range confidence', () => {
    expect(classificationSchema.safeParse({ ...c(), confidence: 150 }).success).toBe(false);
  });

  it('rejects an audience outside the four we handle', () => {
    expect(classificationSchema.safeParse({ ...c(), audience: 'lawyer' }).success).toBe(false);
  });

  it('rejects a sector or licence that is not on the closed list', () => {
    expect(classificationSchema.safeParse({ ...c(), sectors: ['bakkal'] }).success).toBe(false);
    expect(classificationSchema.safeParse({ ...c(), licenses: ['avukat'] }).success).toBe(false);
  });

  it('tells the model an empty sector list is the safe answer', () => {
    expect(CLASSIFIER_SYSTEM_PROMPT_TR).toContain('boş liste kimseyi elemez');
  });
});

describe('estimateClassifyCostUsd', () => {
  it('prices Luna about a fifth of the nearest Claude tier', () => {
    const usage = { inputTokens: 1_000_000, outputTokens: 100_000 };
    const luna = estimateClassifyCostUsd('gpt-5.6-luna', usage);
    const haiku = estimateClassifyCostUsd('claude-haiku-4-5', usage);
    expect(luna).toBeCloseTo(0.32, 2); // 1M x $0.20 + 0.1M x $1.20
    expect(haiku).toBeCloseTo(1.5, 2);
    expect(luna).toBeLessThan(haiku / 4);
  });

  it('returns zero for a model it has no rate for, rather than guessing', () => {
    expect(estimateClassifyCostUsd('unknown-model', { inputTokens: 1000, outputTokens: 100 })).toBe(0);
  });
});
