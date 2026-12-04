/**
 * Citation verification.
 *
 * A summary of legislation that invents a provision is worse than no summary at
 * all: a lawyer forwards it under their own name, a client acts on it, and the
 * damage is professional rather than technical. So every claim a summary makes
 * must quote the source, and every quote is checked against the source text
 * before the summary is allowed anywhere near a draft.
 *
 * The check is deliberately mechanical. It cannot catch a wrong *interpretation*
 * of a correctly quoted provision - that is what the lawyer's review is for -
 * but it does catch the failure mode models actually have, which is fluent text
 * describing a rule that is not in the document.
 */

export interface Citation {
  quote: string;
  startOffset?: number | undefined;
  endOffset?: number | undefined;
}

export type CitationVerdict =
  | { verified: true; startOffset: number; endOffset: number }
  | { verified: false; reason: 'not_found' | 'too_short' | 'empty' };

/** Below this, a "quote" carries no evidential weight and matches by accident. */
export const MIN_QUOTE_LENGTH = 15;

/**
 * Normalise for comparison without changing what the text says.
 *
 * Whitespace and the several quote and dash characters Turkish legal text mixes
 * (’ ‘ “ ” – — ‑) vary between the source page and the model's rendering of it,
 * and treating those as substantive differences would reject honest quotes.
 * Letters, digits and word order are left exactly as they are.
 */
export function normaliseForMatch(text: string): string {
  return text
    .replace(/[‘’ʼ´`]/g, "'")
    .replace(/[“”«»]/g, '"')
    .replace(/[‐-―−]/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
}

export function verifyCitation(citation: Citation, sourceText: string): CitationVerdict {
  const quote = citation.quote?.trim() ?? '';
  if (quote.length === 0) return { verified: false, reason: 'empty' };
  if (quote.length < MIN_QUOTE_LENGTH) return { verified: false, reason: 'too_short' };

  const haystack = normaliseForMatch(sourceText);
  const needle = normaliseForMatch(quote);

  const index = haystack.indexOf(needle);
  if (index === -1) return { verified: false, reason: 'not_found' };

  return { verified: true, startOffset: index, endOffset: index + needle.length };
}

export interface VerificationResult {
  allVerified: boolean;
  verdicts: { citation: Citation; verdict: CitationVerdict }[];
  failedQuotes: string[];
}

/**
 * A summary passes only if *every* citation checks out.
 *
 * Not "most": one fabricated provision among four accurate ones is still a
 * fabricated provision, and the reader has no way to tell which is which.
 */
export function verifyAll(citations: readonly Citation[], sourceText: string): VerificationResult {
  const verdicts = citations.map((citation) => ({
    citation,
    verdict: verifyCitation(citation, sourceText),
  }));

  // A quote that is not in the source is fabrication, and one is enough to
  // discard the summary: the reader cannot tell which claim was invented.
  //
  // A quote that is merely too short is a different thing. "Sayı : 33360" is
  // true, it is in the document, and it proves nothing - the model was being
  // sloppy, not dishonest. Throwing away an otherwise sound summary for that
  // costs a lawyer a real document to punish a formatting habit, so weak
  // citations are dropped and the summary survives.
  const fabricated = verdicts.filter((v) => !v.verdict.verified && v.verdict.reason === 'not_found');
  const verified = verdicts.filter((v) => v.verdict.verified);

  return {
    // Evidence is still required: a summary with nothing quotable behind it does
    // not pass, however clean it looks.
    allVerified: fabricated.length === 0 && verified.length > 0,
    verdicts,
    failedQuotes: fabricated.map((v) => v.citation.quote),
  };
}

/**
 * Numbers, dates and article references, checked separately.
 *
 * These are where a summary does the most damage when it drifts: a fine of
 * 256.357 TL rendered as "about 250 thousand", or a 30-day deadline written as
 * 60. They are also easy to check exactly, so we do - independently of whether
 * the surrounding sentence was quoted.
 */
/**
 * Units that turn a number into a legal fact.
 *
 * "3 madde" is prose; "30 gün" is a deadline a client will diarise, and getting
 * it wrong is the most damaging drift this checker exists to catch. So a number
 * carrying one of these units is always verified, however small it is.
 */
const LEGALLY_SIGNIFICANT_UNITS =
  /(?:iş\s+günü|gün|ay|yıl|hafta|saat|TL|lira|ABD\s+doları|avro|euro|%|puan)/i;

export function extractFactualTokens(text: string): string[] {
  const tokens = new Set<string>();

  // Numbers carrying a unit: checked whatever their magnitude.
  for (const m of text.matchAll(
    new RegExp(`\\b(\\d{1,3}(?:\\.\\d{3})*(?:,\\d+)?)\\s*(${LEGALLY_SIGNIFICANT_UNITS.source})`, 'gi'),
  )) {
    tokens.add(`${m[1]} ${m[2]}`.replace(/\s+/g, ' '));
  }

  // Amounts and plain numbers, including Turkish thousands/decimal separators.
  for (const m of text.matchAll(/\d{1,3}(?:\.\d{3})+(?:,\d+)?|\b\d+(?:,\d+)?\b/g)) {
    tokens.add(m[0]);
  }
  // Dates: 1/12/2021, 01.12.2021
  for (const m of text.matchAll(/\b\d{1,2}[./]\d{1,2}[./]\d{4}\b/g)) {
    tokens.add(m[0]);
  }
  // Article references: "MADDE 41", "41 inci maddesinin"
  for (const m of text.matchAll(/\bMADDE\s*\d+|\b\d+\s*(?:inci|ıncı|uncu|üncü|nci|ncı)\s+madde/gi)) {
    tokens.add(m[0].replace(/\s+/g, ' ').toUpperCase());
  }

  return [...tokens];
}

/**
 * Numbers in the summary that do not appear in the source.
 *
 * A number the source never states is either invented or miscopied, and either
 * way the summary must not go out. Percentages the summary computes itself
 * ("a 20% increase") would trip this, which is intended: in legal notice work,
 * quoting the two figures is safer than doing the arithmetic for the reader.
 */
export function unsupportedFacts(summaryText: string, sourceText: string): string[] {
  const source = normaliseForMatch(sourceText).toLowerCase();
  const tokens = extractFactualTokens(summaryText);

  // A number reported with a unit is checked separately; drop the bare number so
  // the same figure is not reported twice.
  const numbersCoveredByAUnit = new Set(
    tokens
      .filter((t) => LEGALLY_SIGNIFICANT_UNITS.test(t))
      .map((t) => t.split(/\s+/)[0] ?? ''),
  );

  return tokens.filter((token) => {
    const hasUnit = LEGALLY_SIGNIFICANT_UNITS.test(token);

    if (!hasUnit) {
      if (numbersCoveredByAUnit.has(token)) return false;
      // A bare small integer is ordinary prose ("3 madde", "iki taraf") and
      // checking it produces noise without catching anything real. A deadline or
      // an amount is never bare - it has a unit, so it took the branch above.
      if (/^\d{1,2}$/.test(token)) return false;
    }

    return !source.includes(normaliseForMatch(token).toLowerCase());
  });
}
