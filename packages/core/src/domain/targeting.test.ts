import { describe, expect, it } from 'vitest';
import {
  recipientListDigest,
  selectRecipients,
  suggestedRecipientIds,
  type TargetableDocument,
  type TargetableRecipient,
} from './targeting.js';

/** A recipient with the boring fields filled in, so each test states only what it is about. */
function recipient(over: Partial<TargetableRecipient> & { id: string }): TargetableRecipient {
  return {
    segments: ['entrepreneur'],
    topicInterests: [],
    optedOut: false,
    suppressed: false,
    ...over,
  };
}

const investorDoc: TargetableDocument = { audience: 'investor', topics: ['capital_markets'] };
const entrepreneurDoc: TargetableDocument = { audience: 'entrepreneur', topics: ['tax'] };
const bothDoc: TargetableDocument = { audience: 'both', topics: ['data_protection'] };

describe('selectRecipients: the audience gate', () => {
  /**
   * The mandatory regression test (design §7.2, CLAUDE.md test rules).
   *
   * This is the product's sharpest promise: a law firm's entrepreneur clients
   * must never receive a capital-markets circular written for investors. It is a
   * unit test rather than an integration test on purpose - the rule that matters
   * most should be the cheapest one to keep honest.
   */
  it('never puts an investor document in front of an entrepreneur-only recipient', () => {
    const founder = recipient({ id: 'founder', segments: ['entrepreneur'] });

    const [decision] = selectRecipients(investorDoc, [founder]);

    expect(decision?.matched).toBe(false);
    expect(decision).toMatchObject({ skippedBecause: 'audience_mismatch' });
    expect(suggestedRecipientIds(selectRecipients(investorDoc, [founder]))).toEqual([]);
  });

  it('and the mirror case: an entrepreneur document never reaches an investor-only recipient', () => {
    const fund = recipient({ id: 'fund', segments: ['investor'] });
    expect(selectRecipients(entrepreneurDoc, [fund])[0]).toMatchObject({
      matched: false,
      skippedBecause: 'audience_mismatch',
    });
  });

  it('matches a recipient who carries the document audience among several segments', () => {
    const angel = recipient({ id: 'angel', segments: ['entrepreneur', 'investor'] });
    expect(selectRecipients(investorDoc, [angel])[0]).toMatchObject({ matched: true });
  });

  it('sends a `both` document to everyone the firm serves', () => {
    const people = [
      recipient({ id: 'a', segments: ['entrepreneur'] }),
      recipient({ id: 'b', segments: ['investor'] }),
      recipient({ id: 'c', segments: ['entrepreneur', 'investor'] }),
    ];
    expect(suggestedRecipientIds(selectRecipients(bothDoc, people))).toEqual(['a', 'b', 'c']);
  });

  /**
   * `none` is the classifier saying "this concerns nobody we serve" - most of
   * what the Gazette publishes on any given day. It must reach nobody even
   * though such a document should never have been summarised in the first place.
   */
  it('sends a `none` document to nobody, whatever their segments', () => {
    const everyone = [
      recipient({ id: 'a', segments: ['entrepreneur'] }),
      recipient({ id: 'b', segments: ['investor'] }),
      recipient({ id: 'c', segments: ['entrepreneur', 'investor'] }),
    ];
    const decisions = selectRecipients({ audience: 'none', topics: ['tax'] }, everyone);
    expect(suggestedRecipientIds(decisions)).toEqual([]);
    expect(decisions.every((d) => !d.matched)).toBe(true);
  });
});

describe('selectRecipients: the topic gate', () => {
  it('treats an empty interest list as "every topic", per the schema', () => {
    const generalist = recipient({ id: 'g', segments: ['investor'], topicInterests: [] });
    expect(selectRecipients(investorDoc, [generalist])[0]).toMatchObject({ matched: true });
  });

  it('drops a recipient whose interests do not overlap the document', () => {
    const labourOnly = recipient({
      id: 'labour',
      segments: ['investor'],
      topicInterests: ['labour'],
    });
    expect(selectRecipients(investorDoc, [labourOnly])[0]).toMatchObject({
      matched: false,
      skippedBecause: 'topic_mismatch',
    });
  });

  it('keeps a recipient when any one interest overlaps', () => {
    const partial = recipient({
      id: 'partial',
      segments: ['investor'],
      topicInterests: ['labour', 'capital_markets'],
    });
    expect(selectRecipients(investorDoc, [partial])[0]).toMatchObject({ matched: true });
  });
});

describe('selectRecipients: gate order', () => {
  /**
   * Order is not cosmetic. Suppression is absolute - a hard bounce or a
   * complaint outranks every other rule - so it is reported even when a later
   * gate would also have excluded the person. Reporting `audience_mismatch` for
   * a suppressed address would suggest the address is merely off-topic and might
   * be worth adding manually, which is exactly the mistake that turns a
   * complaint into a second complaint.
   */
  it('reports suppression ahead of every other reason', () => {
    const bounced = recipient({
      id: 'bounced',
      segments: ['entrepreneur'],
      topicInterests: ['labour'],
      suppressed: true,
      optedOut: true,
    });
    expect(selectRecipients(investorDoc, [bounced])[0]).toMatchObject({
      matched: false,
      skippedBecause: 'suppressed',
    });
  });

  it('reports opt-out ahead of the audience and topic gates', () => {
    const left = recipient({
      id: 'left',
      segments: ['entrepreneur'],
      topicInterests: ['labour'],
      optedOut: true,
    });
    expect(selectRecipients(investorDoc, [left])[0]).toMatchObject({
      matched: false,
      skippedBecause: 'opted_out',
    });
  });

  it('never matches someone who opted out, even on a perfectly relevant document', () => {
    const left = recipient({ id: 'left', segments: ['investor'], optedOut: true });
    expect(selectRecipients(investorDoc, [left])[0]).toMatchObject({ matched: false });
  });
});

describe('selectRecipients: the explanation', () => {
  it('records which segments and topics caused the match', () => {
    const decision = selectRecipients(
      { audience: 'both', topics: ['tax', 'labour'] },
      [recipient({ id: 'x', segments: ['entrepreneur'], topicInterests: ['labour', 'energy'] })],
    )[0];

    expect(decision).toEqual({
      recipientId: 'x',
      matched: true,
      matchedSegments: ['entrepreneur'],
      matchedTopics: ['labour'],
      // A general instrument and a client without a profile: no profile reason is claimed.
      matchedSectors: [],
      matchedLicenses: [],
    });
  });

  it('reports every document topic when the recipient filters on none of them', () => {
    const decision = selectRecipients(
      { audience: 'investor', topics: ['tax', 'banking'] },
      [recipient({ id: 'x', segments: ['investor'], topicInterests: [] })],
    )[0];
    expect(decision).toMatchObject({ matchedTopics: ['tax', 'banking'] });
  });

  it('names only the segments that actually matched, not everything the recipient is', () => {
    const decision = selectRecipients(
      investorDoc,
      [recipient({ id: 'x', segments: ['entrepreneur', 'investor'] })],
    )[0];
    expect(decision).toMatchObject({ matchedSegments: ['investor'] });
  });
});

describe('selectRecipients: shape', () => {
  it('returns one decision per recipient, in the order given', () => {
    const people = [
      recipient({ id: 'a', segments: ['investor'] }),
      recipient({ id: 'b', segments: ['entrepreneur'] }),
      recipient({ id: 'c', segments: ['investor'], suppressed: true }),
    ];
    expect(selectRecipients(investorDoc, people).map((d) => d.recipientId)).toEqual(['a', 'b', 'c']);
  });

  it('does not mutate its inputs', () => {
    const person = recipient({ id: 'a', segments: ['investor'], topicInterests: ['tax'] });
    const before = structuredClone(person);
    selectRecipients(investorDoc, [person]);
    expect(person).toEqual(before);
  });

  it('handles a firm with no recipients at all', () => {
    expect(selectRecipients(investorDoc, [])).toEqual([]);
  });
});

describe('recipientListDigest', () => {
  it('describes the set, not the order it was read in', () => {
    expect(recipientListDigest(['b', 'a', 'c'])).toBe(recipientListDigest(['a', 'b', 'c']));
  });

  it('ignores duplicates', () => {
    expect(recipientListDigest(['a', 'a', 'b'])).toBe(recipientListDigest(['a', 'b']));
  });

  it('changes when somebody is added', () => {
    expect(recipientListDigest(['a', 'b'])).not.toBe(recipientListDigest(['a', 'b', 'c']));
  });

  it('changes when somebody is removed', () => {
    expect(recipientListDigest(['a', 'b', 'c'])).not.toBe(recipientListDigest(['a', 'b']));
  });

  it('produces the sha256 shape the drafts table checks for', () => {
    expect(recipientListDigest(['a'])).toMatch(/^[0-9a-f]{64}$/);
  });

  it('has a stable value for the empty list, so "nobody" is still approvable', () => {
    expect(recipientListDigest([])).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('selectRecipients: the profile gate', () => {
  /** A regulation addressed to electronic money institutions, sector fintech. */
  const eMoneyRule: TargetableDocument = {
    audience: 'entrepreneur',
    topics: ['banking'],
    sectors: ['fintech_payments'],
    licenses: ['e_money_institution'],
  };

  it('suggests the client holding the licence, and says that is why', () => {
    const emoney = recipient({ id: 'emoney', licenses: ['e_money_institution'], sectors: ['fintech_payments'] });

    expect(selectRecipients(eMoneyRule, [emoney])[0]).toMatchObject({
      matched: true,
      matchedLicenses: ['e_money_institution'],
      matchedSectors: ['fintech_payments'],
    });
  });

  it('skips a client whose recorded profile holds none of what the instrument is addressed to', () => {
    const builder = recipient({ id: 'builder', sectors: ['construction_real_estate'] });

    expect(selectRecipients(eMoneyRule, [builder])[0]).toMatchObject({
      matched: false,
      skippedBecause: 'profile_mismatch',
    });
  });

  /**
   * The failure this gate must never cause: a client missing a rule because the
   * firm has not filled in a profile. Unknown is not a mismatch.
   */
  it('lets a client with no profile through, as a general match', () => {
    const unknown = recipient({ id: 'unknown' });

    expect(selectRecipients(eMoneyRule, [unknown])[0]).toMatchObject({
      matched: true,
      matchedSectors: [],
      matchedLicenses: [],
    });
  });

  it('lets everyone through when the instrument is general', () => {
    const general: TargetableDocument = { audience: 'entrepreneur', topics: ['tax'] };
    const builder = recipient({ id: 'builder', sectors: ['construction_real_estate'] });

    expect(selectRecipients(general, [builder])[0]).toMatchObject({ matched: true });
  });

  it('matches on either dimension: a licence is enough without the sector', () => {
    const emoneyFiledElsewhere = recipient({
      id: 'x',
      sectors: ['ecommerce_retail'],
      licenses: ['e_money_institution'],
    });

    expect(selectRecipients(eMoneyRule, [emoneyFiledElsewhere])[0]).toMatchObject({
      matched: true,
      matchedLicenses: ['e_money_institution'],
      matchedSectors: [],
    });
  });

  it('only rules out on a dimension both sides filled in', () => {
    // The instrument names a licence only; the firm recorded a sector only. The
    // client may well hold the licence - nothing says otherwise.
    const licenceOnlyRule: TargetableDocument = {
      audience: 'entrepreneur',
      topics: ['banking'],
      licenses: ['e_money_institution'],
    };
    const sectorOnlyClient = recipient({ id: 'y', sectors: ['construction_real_estate'] });

    expect(selectRecipients(licenceOnlyRule, [sectorOnlyClient])[0]).toMatchObject({ matched: true });
  });

  /** The profile narrows; it never widens. Red line #3 still holds with a perfect profile fit. */
  it('never lets a profile carry an investor document to an entrepreneur-only client', () => {
    const investorRule: TargetableDocument = {
      audience: 'investor',
      topics: ['capital_markets'],
      licenses: ['portfolio_manager'],
    };
    const founderWithLicence = recipient({
      id: 'z',
      segments: ['entrepreneur'],
      licenses: ['portfolio_manager'],
    });

    expect(selectRecipients(investorRule, [founderWithLicence])[0]).toMatchObject({
      matched: false,
      skippedBecause: 'audience_mismatch',
    });
  });
});
