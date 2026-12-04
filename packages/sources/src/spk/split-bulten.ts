/**
 * Cutting an SPK bulletin into the decisions it actually contains.
 *
 * The bulletin is not a document, it is a week. The Board meets, and everything
 * it decided appears together in one numbered PDF: share issuances approved,
 * new operating licences, application outcomes, special situations. Summarising
 * that as a single thing failed, and failed for the right reason - the citation
 * check rejected it with `unsupported_facts`, because no single sentence of a
 * fifty-page collection supports a claim about the collection.
 *
 * It was the summary that was wrong, not the check. A capital markets lawyer
 * does not want "this week the Board approved several issuances"; they want to
 * know whether the Board licensed something, refused something, or said
 * anything that changes what their client may do.
 *
 * So the bulletin is cut along the seams the institution itself put in: lettered
 * sections, `A.` through however far that week runs. Each one is a coherent
 * decision type, self-contained, and short enough that a summary over it can be
 * grounded in a quote from it.
 *
 * The whole bulletin stays reachable - every section carries the same URL, and
 * the section letter as a fragment - so "show me the original" is still one
 * click and still lands on the institution's own PDF.
 */

export interface BulletinSection {
  /** `A`, `B`, … Used in the sub-document's URL fragment and its title. */
  letter: string;
  /** The institution's own heading for the section. */
  headingTr: string;
  /**
   * The section's text, with the bulletin's identifying header prepended.
   *
   * Prepended rather than left out because a summary of section B has to be
   * able to say *which* bulletin it came from, and every claim in a summary must
   * be traceable to a verbatim quote in the text it was given. Without the
   * header, "SPK Bülteni 2026/58" would be a fact with no source.
   */
  text: string;
}

const SECTION_RE = /^([A-ZÇĞİÖŞÜ])\.\s+([^\n]{6,140})$/gm;

/**
 * Page furniture, removed before splitting.
 *
 * The address block and the rule above it repeat on every page, so left in they
 * would appear several times inside a section and could be quoted as if they
 * were part of a decision. A citation pointing at the Ankara office's fax number
 * is not a false claim, but it is the kind of thing that makes a lawyer stop
 * trusting the citations that matter.
 */
const FURNITURE = [
  /^_{20,}$/gm,
  /^MERKEZ\s+Eskişehir Yolu[^\n]*$/gim,
  /^İSTANBUL TEMSİLCİLİĞİ[^\n]*$/gim,
  /^\s*\d{1,3}\s*$/gm,
];

export function splitSpkBulten(bodyText: string): BulletinSection[] {
  let text = bodyText;
  for (const re of FURNITURE) text = text.replace(re, '');
  text = text.replace(/\n{3,}/g, '\n\n');

  // The first few lines name the institution, the bulletin and its date. Taken
  // as the header rather than assumed to be three lines: the institution has
  // reformatted this before.
  const firstSection = SECTION_RE.exec(text);
  SECTION_RE.lastIndex = 0;
  const header = (firstSection ? text.slice(0, firstSection.index) : '').trim();

  const marks: { letter: string; heading: string; at: number }[] = [];
  let match: RegExpExecArray | null;
  SECTION_RE.lastIndex = 0;
  while ((match = SECTION_RE.exec(text)) !== null) {
    marks.push({ letter: match[1]!, heading: match[2]!.trim(), at: match.index });
  }

  const sections: BulletinSection[] = [];
  for (let i = 0; i < marks.length; i += 1) {
    const mark = marks[i]!;
    const end = i + 1 < marks.length ? marks[i + 1]!.at : text.length;
    const body = text.slice(mark.at, end).trim();

    // A heading with nothing under it is a heading, not a decision. Summarising
    // it would produce a sentence restating the title, which reads like content
    // and is not.
    if (body.length < 120) continue;

    // A signpost is not a decision either.
    //
    // Bulletin 2026/58's section D is one sentence and a link: "the special
    // situation disclosures of companies whose instruments are not traded on an
    // exchange can be reached at …". Summarised, it produced a summary that
    // failed its citation check - correctly, there being nothing in it to
    // support a claim about - and it would have done so every week, costing a
    // model call and putting a failure line in the operator's report for a
    // section that can never succeed.
    //
    // Measured structurally rather than by wording: strip the links, and if what
    // remains is barely a sentence, the section was the link.
    const withoutLinks = body.replace(/https?:\/\/\S+/g, '').trim();
    if (withoutLinks.length < body.length && withoutLinks.length < 200) continue;

    sections.push({
      letter: mark.letter,
      headingTr: mark.heading,
      text: header ? `${header}\n\n${body}` : body,
    });
  }

  return sections;
}

/** Did this text look like a bulletin at all? */
export function looksLikeSpkBulten(bodyText: string): boolean {
  return /SERMAYE\s+PİYASASI\s+KURULU/i.test(bodyText) && /B[ÜU]LTEN/i.test(bodyText);
}
