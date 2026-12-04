import { describe, expect, it } from 'vitest';
import { selectRecipients as coreSelect, type TargetableRecipient } from '@mr/core';
import { selectRecipients, skipReasonTr, matchReasonTr, type TargetClient, type TargetDocument } from './targeting';

/**
 * The panel's rule gives the core rule's answer.
 *
 * The screens compute suggestions from example data until they read the API,
 * and a lawyer learning how targeting behaves from a copy that disagreed with
 * the real one would be learning something false. So both run over every
 * combination of a small but complete set of documents and clients, and must
 * agree on every decision - matched or not, which gate, which reasons.
 */

const DOCUMENTS: TargetDocument[] = [];
for (const audience of ['entrepreneur', 'investor', 'both', 'none'] as const) {
  for (const topics of [[], ['tax'], ['tax', 'banking']] as const) {
    for (const sectors of [[], ['fintech_payments'], ['energy', 'fintech_payments']] as const) {
      for (const licenses of [[], ['payment_institution'], ['bank', 'e_money_institution']] as const) {
        DOCUMENTS.push({ audience, topics: [...topics], sectors: [...sectors], licenses: [...licenses] });
      }
    }
  }
}

const CLIENTS: TargetClient[] = [];
let n = 0;
for (const segments of [[], ['entrepreneur'], ['investor'], ['entrepreneur', 'investor']] as const) {
  for (const topicInterests of [[], ['tax'], ['labour']] as const) {
    for (const sectors of [[], ['fintech_payments'], ['construction_real_estate']] as const) {
      for (const licenses of [[], ['payment_institution'], ['bank']] as const) {
        for (const [optedOut, suppressed] of [[false, false], [true, false], [false, true]] as const) {
          CLIENTS.push({
            id: `c-${(n += 1)}`,
            segments: [...segments],
            topicInterests: [...topicInterests],
            sectors: [...sectors],
            licenses: [...licenses],
            optedOut,
            suppressed,
          });
        }
      }
    }
  }
}

describe('the panel’s targeting is the core targeting', () => {
  it(`decides all ${DOCUMENTS.length * CLIENTS.length} document–client pairs the same way`, () => {
    for (const document of DOCUMENTS) {
      const mine = selectRecipients(document, CLIENTS);
      const theirs = coreSelect(document, CLIENTS as unknown as TargetableRecipient[]);
      expect(mine).toEqual(theirs);
    }
  });
});

describe('the reasons it prints', () => {
  const payments: TargetDocument = {
    audience: 'investor',
    topics: ['banking'],
    sectors: [],
    licenses: ['payment_institution'],
  };

  it('names the licence when the licence is why', () => {
    const [decision] = selectRecipients(payments, [
      { id: 'a', segments: ['investor'], topicInterests: [], sectors: [], licenses: ['payment_institution'], optedOut: false, suppressed: false },
    ]);
    if (!decision?.matched) throw new Error('expected a match');
    expect(matchReasonTr(decision)).toEqual({ strength: 'license', labelTr: 'Ödeme kuruluşu' });
  });

  it('says why a client with another licence was left off', () => {
    expect(skipReasonTr('profile_mismatch', payments, { segments: ['investor'], topicInterests: [] })).toBe(
      'Belge Ödeme kuruluşu için; müvekkilin profilinde yok.',
    );
  });

  it('gets the Turkish right for both segments', () => {
    const client = { segments: ['entrepreneur'] as const, topicInterests: [] };
    expect(skipReasonTr('audience_mismatch', payments, client)).toBe(
      'Belge yatırımcılara yönelik; müvekkil girişimci segmentinde.',
    );
    expect(
      skipReasonTr('audience_mismatch', { ...payments, audience: 'entrepreneur' }, { segments: ['investor'], topicInterests: [] }),
    ).toBe('Belge girişimcilere yönelik; müvekkil yatırımcı segmentinde.');
  });
});
