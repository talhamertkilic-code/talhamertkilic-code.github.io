import { createHash } from 'node:crypto';
import type { Audience, DeliverableAudience, Topic } from './audience.js';
import { audienceMatches } from './audience.js';
import type { License, Sector } from './profile.js';

/**
 * Which of a firm's clients a document concerns (design §7.2).
 *
 * The whole decision lives here, as a pure function over plain data: no
 * database, no tenant, no I/O. That is deliberate. The product's sharpest
 * promise - an investor circular never reaches an entrepreneur-only client -
 * deserves the cheapest possible test, and a function like this one can be
 * exhausted in milliseconds without a Postgres anywhere near it.
 *
 * Matching a client list with a model was never on the table: sending recipient
 * data to Claude would breach red line #1.
 */

/** The parts of a classified document that decide who hears about it. */
export interface TargetableDocument {
  /** entrepreneur | investor | both | none, from `document_tags`. */
  audience: Audience;
  topics: readonly Topic[];
  /**
   * The sectors the instrument is addressed to. Empty means it is general - a
   * tax rule for every company - and then nobody is narrowed out by sector.
   */
  sectors?: readonly Sector[];
  /** The regulated statuses it is addressed to: "elektronik para kuruluşları". Empty means general. */
  licenses?: readonly License[];
}

/** A recipient reduced to the fields targeting is allowed to look at. */
export interface TargetableRecipient {
  id: string;
  segments: readonly DeliverableAudience[];
  /** Optional narrowing. Empty means every topic - see `recipients.topic_interests`. */
  topicInterests: readonly Topic[];
  /** The client's sectors. Empty means the firm has not said, which narrows nothing. */
  sectors?: readonly Sector[];
  /** The client's regulated statuses. Empty means none recorded. */
  licenses?: readonly License[];
  /** `recipients.opted_out_at` is set. */
  optedOut: boolean;
  /** The address is on `suppression_list`: hard bounce, complaint or opt-out. */
  suppressed: boolean;
}

/**
 * Why somebody was left off the list.
 *
 * Kept distinct rather than collapsed into "no", because the lawyer's screen
 * answers "why isn't my client here?" with it, and the four answers call for
 * four different reactions.
 */
export type SkipReason =
  | 'suppressed'
  | 'opted_out'
  | 'audience_mismatch'
  | 'topic_mismatch'
  /** The instrument is addressed to sectors or licences this client's profile does not hold. */
  | 'profile_mismatch';

export type TargetDecision =
  | {
      recipientId: string;
      matched: true;
      /** The recipient's own segments that this document speaks to. */
      matchedSegments: DeliverableAudience[];
      /** The document topics this recipient asked about; all of them if they filter on none. */
      matchedTopics: Topic[];
      /** The client's sectors the instrument is addressed to. Empty when either side is general. */
      matchedSectors: Sector[];
      /** The client's licences the instrument is addressed to - the strongest reason there is. */
      matchedLicenses: License[];
    }
  | {
      recipientId: string;
      matched: false;
      skippedBecause: SkipReason;
    };

const DELIVERABLE: readonly DeliverableAudience[] = ['entrepreneur', 'investor'];

/**
 * Decide, for every recipient, whether this document concerns them.
 *
 * Gate order is part of the contract and is fixed by test:
 *
 *   1. suppression  - absolute; a hard bounce or complaint outranks everything
 *   2. opt-out      - the person asked us to stop
 *   3. audience     - the entrepreneur/investor rule
 *   4. topic        - optional narrowing within an audience
 *   5. profile      - an instrument addressed to particular sectors or licences
 *                     skips a client whose profile holds none of them
 *
 * The profile gate only ever narrows when both sides have said something. A
 * general instrument (no sector, no licence) reaches everyone the first four
 * gates let through, and a client whose firm has not filled in a profile is
 * treated as unknown rather than as a mismatch - a missing profile must not be
 * the reason a client never hears about a rule that binds them.
 *
 * Suppression and opt-out come first so that the reported reason is the one that
 * matters. Telling a lawyer their client was "off-topic" when the address has
 * actually bounced invites them to add the person back by hand, which is how one
 * complaint becomes two.
 *
 * Every recipient gets a decision, including the ones that did not match. The
 * caller persists only the matches (a row per non-match would be O(recipients)
 * per draft and answers no question), but it has the full picture in hand for as
 * long as it needs it.
 */
export function selectRecipients(
  document: TargetableDocument,
  recipients: readonly TargetableRecipient[],
): TargetDecision[] {
  return recipients.map((recipient) => decide(document, recipient));
}

function decide(
  document: TargetableDocument,
  recipient: TargetableRecipient,
): TargetDecision {
  if (recipient.suppressed) {
    return { recipientId: recipient.id, matched: false, skippedBecause: 'suppressed' };
  }
  if (recipient.optedOut) {
    return { recipientId: recipient.id, matched: false, skippedBecause: 'opted_out' };
  }
  if (!audienceMatches(document.audience, recipient.segments)) {
    return { recipientId: recipient.id, matched: false, skippedBecause: 'audience_mismatch' };
  }

  const matchedTopics = intersectTopics(document.topics, recipient.topicInterests);
  if (matchedTopics.length === 0) {
    return { recipientId: recipient.id, matched: false, skippedBecause: 'topic_mismatch' };
  }

  const profile = matchProfile(document, recipient);
  if (!profile.matches) {
    return { recipientId: recipient.id, matched: false, skippedBecause: 'profile_mismatch' };
  }

  return {
    recipientId: recipient.id,
    matched: true,
    matchedSegments: matchingSegments(document.audience, recipient.segments),
    matchedTopics,
    matchedSectors: profile.sectors,
    matchedLicenses: profile.licenses,
  };
}

/**
 * The profile gate, and the reasons it gives.
 *
 * An instrument that names sectors or licences is addressed to those; a client
 * whose profile holds at least one of them matches, and a client whose profile
 * holds none is skipped. Either side being empty means there is nothing to
 * compare, and the gate lets the client through - with no profile reason, so the
 * screen shows the match as general rather than claiming a fit it never checked.
 *
 * Sector and licence are alternatives, not both required: a regulation for
 * payment institutions concerns a client holding that licence whether or not
 * the firm filed it under "fintech", and a sector-wide rule concerns every
 * company in the sector whatever it is licensed as.
 *
 * And only a dimension both sides filled in can rule a client out. An
 * instrument tagged only with a licence says nothing about a client whose firm
 * recorded only a sector - that client might hold the licence and nobody wrote
 * it down - so the comparison is "unknown", and unknown lets them through.
 */
function matchProfile(
  document: TargetableDocument,
  recipient: TargetableRecipient,
): { matches: boolean; sectors: Sector[]; licenses: License[] } {
  const docSectors = document.sectors ?? [];
  const docLicenses = document.licenses ?? [];
  const clientSectors = recipient.sectors ?? [];
  const clientLicenses = recipient.licenses ?? [];

  const sectors = docSectors.filter((s) => clientSectors.includes(s));
  const licenses = docLicenses.filter((l) => clientLicenses.includes(l));

  const sectorsComparable = docSectors.length > 0 && clientSectors.length > 0;
  const licensesComparable = docLicenses.length > 0 && clientLicenses.length > 0;
  if (!sectorsComparable && !licensesComparable) return { matches: true, sectors, licenses };

  return {
    matches: (sectorsComparable && sectors.length > 0) || (licensesComparable && licenses.length > 0),
    sectors,
    licenses,
  };
}

/**
 * Which of the recipient's segments this document speaks to.
 *
 * A `both` document matches every segment the recipient holds; a single-audience
 * document matches only that one. Reporting the intersection rather than the
 * recipient's whole segment list is what makes the explanation true: an angel
 * investor who is also a founder is on this list *as an investor*.
 */
function matchingSegments(
  audience: Audience,
  segments: readonly DeliverableAudience[],
): DeliverableAudience[] {
  if (audience === 'both') return DELIVERABLE.filter((s) => segments.includes(s));
  return DELIVERABLE.filter((s) => s === audience && segments.includes(s));
}

/**
 * The topics that justify this delivery.
 *
 * An empty interest list means "everything" (the schema says so), so it yields
 * the document's own topics rather than nothing - which also keeps the returned
 * explanation informative for the majority of recipients, who set no filter.
 *
 * A document with no topics at all cannot pass a recipient who filters: we have
 * nothing to show would interest them.
 */
function intersectTopics(
  documentTopics: readonly Topic[],
  interests: readonly Topic[],
): Topic[] {
  if (interests.length === 0) return [...documentTopics];
  return documentTopics.filter((t) => interests.includes(t));
}

/** The list the lawyer is shown, in the order the recipients were given. */
export function suggestedRecipientIds(decisions: readonly TargetDecision[]): string[] {
  return decisions.filter((d) => d.matched).map((d) => d.recipientId);
}

/**
 * A fingerprint of exactly which people a lawyer approved.
 *
 * Approval covers the recipient list as well as the text (CLAUDE.md red line
 * #2), and targeting can run again between the lawyer reading the screen and
 * pressing approve - a new client added that morning, an opt-out arriving. What
 * they agreed to therefore has to be recorded rather than re-derived later.
 *
 * Sorted and de-duplicated first, so the digest describes the set rather than
 * the order it happened to be read in. Not `contentHash`: that one strips HTML
 * and collapses whitespace, which is right for a fetched page and quietly wrong
 * for a list of identifiers.
 */
export function recipientListDigest(recipientIds: readonly string[]): string {
  const canonical = [...new Set(recipientIds)].sort().join('\n');
  return createHash('sha256').update(canonical, 'utf8').digest('hex');
}
