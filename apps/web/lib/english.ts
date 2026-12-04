/**
 * English text for the example drafts, as `GET /taslaklar/:id` returns it in
 * `english.machine`: the shared translation of the machine's Turkish summary.
 *
 * Written out for the flash bulletin of every example, and for the executive
 * summary of the payments regulation, because those are the texts a lawyer
 * previewing the panel will open. Other styles say their English is being
 * prepared - which is what the product says while a translation is queued.
 *
 * `english.test.ts` runs the real drift check from @mr/ai over these, so an
 * example cannot show a translation the product would refuse.
 */

export interface EnglishText {
  subject: string;
  body: string;
}

const ENGLISH: Record<string, Record<string, EnglishText>> = {
  'd-1': {
    flash: {
      subject: 'Liveness verification now mandatory for remote customer identification',
      body:
        'Payment institutions must now combine video calls with liveness verification when onboarding customers remotely. ' +
        'In force from 1 January 2027. Existing customer relationships are out of scope; no re-identification is required.',
    },
    executive: {
      subject: 'Remote identity verification at payment institutions: what changed and what to do',
      body: [
        'The amendment makes liveness verification mandatory, in addition to the video call, for remote customer onboarding. The Regulation defines liveness verification as “establishing by technical means that the customer is physically present”, so an existing video-call solution is not sufficient on its own.',
        'The scope is narrow. Provisional Article 4 excludes customer relationships established before the amendment enters into force and requires no re-identification of existing customers; the obligation concerns new onboarding flows only.',
        'The timetable starts on 1 January 2027. The work is technical rather than legal: the identity verification provider should be asked about liveness support today, because if it is not supported the integration may not fit this timetable.',
      ].join('\n\n'),
    },
  },
  'd-2': {
    flash: {
      subject: 'Data Controllers Registry (VERBİS) exemption: thresholds redefined',
      body:
        'The registration exemption now depends on an annual threshold of 50 employees and TRY 100 million in balance sheet total. ' +
        'Data controllers that later exceed the threshold must register within thirty days. The Decision is in force from its publication.',
    },
  },
  'd-3': {
    flash: {
      subject: 'Basis for calculating the rent increase cap clarified',
      body:
        'Under Article 344 of the Turkish Code of Obligations, the rate applied to rent increases is confirmed as the change in the twelve-month average of the consumer price index. ' +
        'The calculation uses the index announced in the month before the rental period begins.',
    },
  },
  'd-4': {
    flash: {
      subject: 'Mediation fees rise from 1 January 2027',
      body:
        'The fee for the first two hours and the hourly fees per party in mandatory mediation have been increased. ' +
        'The new amounts apply to mediation proceedings starting after 1 January 2027; proceedings under way on that date are completed under the previous tariff. ' +
        'Cost estimates given to clients should use the 2027 amounts.',
    },
  },
};

/** The machine English for a change and a style, or null while it is being prepared. */
export function englishFor(changeId: string, style: string): EnglishText | null {
  return ENGLISH[changeId]?.[style] ?? null;
}

/** Every example translation with its change and style, for the drift test. */
export function allEnglish(): { changeId: string; style: string; text: EnglishText }[] {
  return Object.entries(ENGLISH).flatMap(([changeId, styles]) =>
    Object.entries(styles).map(([style, text]) => ({ changeId, style, text })),
  );
}

/**
 * Whether the English says something the Turkish no longer does - the same
 * rule as `englishIsStale` in @mr/db, which approval enforces.
 */
export function englishIsStale(input: { trEditedAt: number | null; enEditedAt: number | null }): boolean {
  if (input.trEditedAt === null) return false;
  if (input.enEditedAt === null) return true;
  return input.enEditedAt < input.trEditedAt;
}
