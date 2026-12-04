import {
  LICENSE_SHORT_TR,
  SECTOR_SHORT_TR,
  TOPIC_LABELS_TR,
  type License,
  type Sector,
  type Topic,
} from './taxonomy';

/**
 * Who a document concerns, as the panel works it out while it runs on example
 * data.
 *
 * The rule itself lives in `packages/core/src/domain/targeting.ts`, and once the
 * panel reads `GET /taslaklar/:id` the API answers with the result of that
 * function - `onaylanacak` for the suggested, `onerilmeyenler` with a reason for
 * the rest. Until then the screens need the same answers from the stand-in data,
 * and a second rule that merely looked similar would teach the wrong thing about
 * the real one. `targeting.test.ts` runs both over the same cases and requires
 * the same decision, gate for gate.
 *
 * The gates, in the order that decides which reason is reported:
 * suppression, opt-out, audience, topic, profile.
 */

export type Segment = 'entrepreneur' | 'investor';
export type DocumentAudience = Segment | 'both' | 'none';

export interface TargetDocument {
  audience: DocumentAudience;
  topics: readonly Topic[];
  sectors: readonly Sector[];
  licenses: readonly License[];
}

export interface TargetClient {
  id: string;
  segments: readonly Segment[];
  topicInterests: readonly Topic[];
  sectors: readonly Sector[];
  licenses: readonly License[];
  optedOut: boolean;
  suppressed: boolean;
}

export type SkipReason =
  | 'suppressed'
  | 'opted_out'
  | 'audience_mismatch'
  | 'topic_mismatch'
  | 'profile_mismatch';

export type Decision =
  | {
      recipientId: string;
      matched: true;
      matchedSegments: Segment[];
      matchedTopics: Topic[];
      matchedSectors: Sector[];
      matchedLicenses: License[];
    }
  | { recipientId: string; matched: false; skippedBecause: SkipReason };

const DELIVERABLE: readonly Segment[] = ['entrepreneur', 'investor'];

export function decide(document: TargetDocument, client: TargetClient): Decision {
  if (client.suppressed) return { recipientId: client.id, matched: false, skippedBecause: 'suppressed' };
  if (client.optedOut) return { recipientId: client.id, matched: false, skippedBecause: 'opted_out' };

  const audienceOk =
    document.audience !== 'none' &&
    client.segments.length > 0 &&
    (document.audience === 'both' || client.segments.includes(document.audience));
  if (!audienceOk) return { recipientId: client.id, matched: false, skippedBecause: 'audience_mismatch' };

  const matchedTopics =
    client.topicInterests.length === 0
      ? [...document.topics]
      : document.topics.filter((t) => client.topicInterests.includes(t));
  if (matchedTopics.length === 0) {
    return { recipientId: client.id, matched: false, skippedBecause: 'topic_mismatch' };
  }

  const matchedSectors = document.sectors.filter((s) => client.sectors.includes(s));
  const matchedLicenses = document.licenses.filter((l) => client.licenses.includes(l));
  const sectorsComparable = document.sectors.length > 0 && client.sectors.length > 0;
  const licensesComparable = document.licenses.length > 0 && client.licenses.length > 0;
  if (
    (sectorsComparable || licensesComparable) &&
    !((sectorsComparable && matchedSectors.length > 0) || (licensesComparable && matchedLicenses.length > 0))
  ) {
    return { recipientId: client.id, matched: false, skippedBecause: 'profile_mismatch' };
  }

  return {
    recipientId: client.id,
    matched: true,
    matchedSegments:
      document.audience === 'both'
        ? DELIVERABLE.filter((s) => client.segments.includes(s))
        : DELIVERABLE.filter((s) => s === document.audience && client.segments.includes(s)),
    matchedTopics,
    matchedSectors,
    matchedLicenses,
  };
}

export function selectRecipients(document: TargetDocument, clients: readonly TargetClient[]): Decision[] {
  return clients.map((client) => decide(document, client));
}

/* ------------------------------------------------------------------------ */
/* The sentences the screen prints beside each decision.                    */
/* ------------------------------------------------------------------------ */

const SEGMENT_TR: Record<Segment, string> = { entrepreneur: 'girişimci', investor: 'yatırımcı' };
/** Dative plural, spelled out: vowel harmony makes a suffix rule wrong for one of the two. */
const SEGMENT_TO_TR: Record<Segment, string> = { entrepreneur: 'girişimcilere', investor: 'yatırımcılara' };

function list(items: readonly string[], max = 2): string {
  if (items.length <= max) return items.join(', ');
  return `${items.slice(0, max).join(', ')} ve ${items.length - max} diğer`;
}

/**
 * Why a client is on the list, strongest reason first: a licence the instrument
 * names says "this binds you"; a sector says "this is your industry"; a segment
 * alone says "this is the kind of thing you follow".
 */
export function matchReasonTr(decision: Extract<Decision, { matched: true }>): {
  strength: 'license' | 'sector' | 'general';
  labelTr: string;
} {
  if (decision.matchedLicenses.length > 0) {
    return {
      strength: 'license',
      labelTr: list(decision.matchedLicenses.map((l) => LICENSE_SHORT_TR[l])),
    };
  }
  if (decision.matchedSectors.length > 0) {
    return {
      strength: 'sector',
      labelTr: list(decision.matchedSectors.map((s) => SECTOR_SHORT_TR[s])),
    };
  }
  return {
    strength: 'general',
    labelTr: decision.matchedSegments.map((s) => SEGMENT_TR[s]).join(' · ') || 'genel',
  };
}

/** Why a client is not on the list, in a sentence a lawyer can agree with or overrule. */
export function skipReasonTr(
  reason: SkipReason,
  document: TargetDocument,
  client: Pick<TargetClient, 'segments' | 'topicInterests'>,
): string {
  switch (reason) {
    case 'suppressed':
      return 'Adres gönderim dışı (geri döndü ya da şikâyet edildi).';
    case 'opted_out':
      return 'Abonelikten ayrıldı.';
    case 'audience_mismatch':
      if (document.audience === 'none') return 'Belge müvekkillere değil, avukata yönelik.';
      return `Belge ${document.audience === 'both' ? 'her iki segmente' : SEGMENT_TO_TR[document.audience]} yönelik; müvekkil ${
        client.segments.map((s) => SEGMENT_TR[s]).join(' ve ') || 'hiçbir'
      } segmentinde.`;
    case 'topic_mismatch':
      return `Yalnızca ${list(client.topicInterests.map((t) => TOPIC_LABELS_TR[t].toLocaleLowerCase('tr')))} konularını takip ediyor.`;
    case 'profile_mismatch': {
      const addressed = [
        ...document.licenses.map((l) => LICENSE_SHORT_TR[l]),
        ...document.sectors.map((s) => SECTOR_SHORT_TR[s]),
      ];
      return `Belge ${list(addressed)} için; müvekkilin profilinde yok.`;
    }
  }
}
