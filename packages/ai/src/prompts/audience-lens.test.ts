import { describe, expect, it } from 'vitest';
import { LENSES, lensInstructionsTr, shouldSummariseFor } from './audience-lens.js';

describe('lens content', () => {
  it('asks the entrepreneur what they must do and by when', () => {
    // A founder's first question is never "what does this say", it is "what do I
    // have to do and by when".
    const q = LENSES.entrepreneur.mustAnswerTr.join(' ');
    expect(q).toContain('yükümlülük');
    expect(q).toContain('Son tarih');
    expect(q).toContain('İdari para cezası');
  });

  it('asks the investor where it touches the portfolio', () => {
    const q = LENSES.investor.mustAnswerTr.join(' ');
    expect(q).toContain('Portföyümde');
    expect(q).toContain('Değerleme');
    expect(q).toContain('eşik');
  });

  it('warns about the thresholds each reader is most likely to be caught by', () => {
    // Most regulations bind only above a size threshold, and that single fact is
    // the answer to "does this even apply to me".
    expect(LENSES.entrepreneur.cautionsTr.join(' ')).toContain('Eşik değerleri');
    expect(LENSES.investor.cautionsTr.join(' ')).toContain('Eşik ve oran');
  });
});

describe('lensInstructionsTr', () => {
  const entrepreneur = lensInstructionsTr('entrepreneur');

  it('states plainly that a summary is not a shortening', () => {
    // This is the instruction that stops the model producing an even, lossy
    // compression that misses the one sentence the reader needed.
    expect(entrepreneur).toContain('Bu bir kısaltma değil');
    expect(entrepreneur).toContain('BİLMESİ GEREKEN');
  });

  it('tells the model to keep a critical detail even when the document is long', () => {
    expect(entrepreneur).toContain('o ayrıntı özette KALIR');
  });

  it('forbids inventing an answer the source does not give', () => {
    // Legal content tolerates no fabrication; unanswered questions are dropped,
    // not guessed at.
    expect(entrepreneur).toContain('Cevabı uydurma');
    expect(entrepreneur).toContain('cevaplamıyorsa o soruyu atla');
  });

  it('requires numbers and dates to survive verbatim', () => {
    expect(entrepreneur).toContain('yuvarlanmaz');
  });

  it('leads with what that reader asks first', () => {
    expect(entrepreneur).toContain('Aksiyon ve son tarih');
    expect(lensInstructionsTr('investor')).toContain('Etki alanı');
  });

  it('produces genuinely different instructions per audience', () => {
    // If the two lenses collapsed into one, the product would just be a
    // newsletter with two labels on it.
    expect(lensInstructionsTr('investor')).not.toBe(entrepreneur);
    expect(lensInstructionsTr('investor')).toContain('Yatırımcı');
    expect(entrepreneur).toContain('Girişimci');
  });
});

describe('shouldSummariseFor', () => {
  it('writes for both readers when the document concerns both', () => {
    expect(shouldSummariseFor('both', 'entrepreneur')).toBe(true);
    expect(shouldSummariseFor('both', 'investor')).toBe(true);
  });

  it('does not write an investor summary of an entrepreneur-only document', () => {
    // Reaching for relevance costs the lawyer attention and teaches their client
    // to stop opening the emails.
    expect(shouldSummariseFor('entrepreneur', 'investor')).toBe(false);
    expect(shouldSummariseFor('investor', 'entrepreneur')).toBe(false);
  });

  it('writes nothing at all for an irrelevant document', () => {
    expect(shouldSummariseFor('none', 'entrepreneur')).toBe(false);
    expect(shouldSummariseFor('none', 'investor')).toBe(false);
  });
});

describe('the practice lens', () => {
  it('asks the lawyer about deadlines, courts and pending files', () => {
    const q = LENSES.practice.mustAnswerTr.join(' ');
    expect(q).toContain('Süreler');
    expect(q).toContain('derdest');
    expect(q).toContain('arabuluculuk');
  });

  /** A practice summary is only for documents no client lens covers. */
  it('is used for documents that concern no business client, and only those', () => {
    expect(shouldSummariseFor('none', 'practice')).toBe(true);
    expect(shouldSummariseFor('both', 'practice')).toBe(false);
    expect(shouldSummariseFor('entrepreneur', 'practice')).toBe(false);
  });
});
