/**
 * English and German text for the example drafts, as `GET /taslaklar/:id`
 * returns it in `translations.<lang>.machine`: the shared translation of the
 * machine's Turkish summary.
 *
 * Written out for the flash bulletin of every example, and for the executive
 * summary of the payments regulation, because those are the texts a lawyer
 * previewing the panel will open. Other styles say their translation is being
 * prepared - which is what the product says while one is queued.
 *
 * `translations.test.ts` runs the real drift check from @mr/ai over these, in
 * each language, so an example cannot show a translation the product would
 * refuse.
 */

export type TranslationLanguage = 'en' | 'de';

/** In the order the language tabs show them. */
export const TRANSLATION_LANGUAGES: readonly TranslationLanguage[] = ['en', 'de'];

/** How the panel names each language in a sentence: "İngilizce metni kaydet". */
export const TRANSLATION_NAMES: Record<TranslationLanguage, string> = { en: 'İngilizce', de: 'Almanca' };

/** "Bu biçimin İngilizcesi / Almancası hazırlanıyor." */
export const TRANSLATION_POSSESSIVE: Record<TranslationLanguage, string> = { en: 'İngilizcesi', de: 'Almancası' };

/** The subject label, in the language of the text under it. */
export const SUBJECT_LABEL: Record<TranslationLanguage, string> = { en: 'Subject', de: 'Betreff' };

export interface TranslatedText {
  subject: string;
  body: string;
}

const ENGLISH: Record<string, Record<string, TranslatedText>> = {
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

const GERMAN: Record<string, Record<string, TranslatedText>> = {
  'd-1': {
    flash: {
      subject: 'Lebenderkennung bei der Fernidentifizierung von Kunden jetzt verpflichtend',
      body:
        'Zahlungsinstitute müssen bei der Fernaufnahme von Kunden die Videoidentifizierung nun mit einer Lebenderkennung kombinieren. ' +
        'In Kraft ab 1. Januar 2027. Bestehende Kundenbeziehungen sind ausgenommen; eine erneute Identifizierung ist nicht erforderlich.',
    },
    executive: {
      subject: 'Fernidentifizierung bei Zahlungsinstituten: was sich geändert hat und was zu tun ist',
      body: [
        'Die Änderung macht die Lebenderkennung bei der Fernaufnahme von Kunden zusätzlich zur Videoidentifizierung verpflichtend. Die Verordnung definiert die Lebenderkennung als „die technische Feststellung, dass der Kunde physisch anwesend ist“; eine bestehende Lösung mit Videoidentifizierung reicht daher allein nicht aus.',
        'Der Anwendungsbereich ist eng. Die Übergangsvorschrift Artikel 4 nimmt Kundenbeziehungen aus, die vor dem Inkrafttreten der Änderung begründet wurden, und verlangt keine erneute Identifizierung bestehender Kunden; die Pflicht betrifft nur neue Aufnahmeprozesse.',
        'Der Zeitplan beginnt am 1. Januar 2027. Die Arbeit ist eher technischer als rechtlicher Natur: Der Anbieter der Identitätsprüfung sollte schon heute nach der Unterstützung der Lebenderkennung gefragt werden, denn ohne sie passt die Integration möglicherweise nicht in diesen Zeitplan.',
      ].join('\n\n'),
    },
  },
  'd-2': {
    flash: {
      subject: 'Ausnahme vom Register der Verantwortlichen (VERBİS): Schwellenwerte neu festgelegt',
      body:
        'Die Ausnahme von der Registrierungspflicht hängt nun von einem jährlichen Schwellenwert von 50 Beschäftigten und 100 Millionen TRY Bilanzsumme ab. ' +
        'Verantwortliche, die den Schwellenwert später überschreiten, müssen sich innerhalb von dreißig Tagen registrieren. Der Beschluss ist ab seiner Veröffentlichung in Kraft.',
    },
  },
  'd-3': {
    flash: {
      subject: 'Berechnungsgrundlage für die Obergrenze von Mieterhöhungen klargestellt',
      body:
        'Nach Artikel 344 des türkischen Obligationengesetzes wird als maßgeblicher Satz für Mieterhöhungen die Veränderung des Zwölfmonatsdurchschnitts des Verbraucherpreisindex bestätigt. ' +
        'Die Berechnung erfolgt anhand des Index, der in dem Monat vor Beginn der Mietperiode veröffentlicht wurde.',
    },
  },
  'd-4': {
    flash: {
      subject: 'Mediationsgebühren steigen ab 1. Januar 2027',
      body:
        'Die Gebühr für die ersten zwei Stunden und die Stundensätze je Partei in der obligatorischen Mediation wurden angehoben. ' +
        'Die neuen Beträge gelten für Mediationsverfahren, die nach dem 1. Januar 2027 beginnen; zu diesem Zeitpunkt laufende Verfahren werden nach dem bisherigen Tarif abgeschlossen. ' +
        'Kostenschätzungen für Mandanten sollten die Beträge für 2027 zugrunde legen.',
    },
  },
};

const TRANSLATIONS: Record<TranslationLanguage, Record<string, Record<string, TranslatedText>>> = {
  en: ENGLISH,
  de: GERMAN,
};

/** The machine translation for a change, a style and a language, or null while it is being prepared. */
export function translationFor(changeId: string, style: string, language: TranslationLanguage): TranslatedText | null {
  return TRANSLATIONS[language][changeId]?.[style] ?? null;
}

/** Every example translation with its language, change and style, for the drift test. */
export function allTranslations(): { language: TranslationLanguage; changeId: string; style: string; text: TranslatedText }[] {
  return TRANSLATION_LANGUAGES.flatMap((language) =>
    Object.entries(TRANSLATIONS[language]).flatMap(([changeId, styles]) =>
      Object.entries(styles).map(([style, text]) => ({ language, changeId, style, text })),
    ),
  );
}

/**
 * Whether a translation says something the Turkish no longer does - the same
 * rule as `translationIsStale` in @mr/db, which approval enforces.
 */
export function translationIsStale(input: { trEditedAt: number | null; translationEditedAt: number | null }): boolean {
  if (input.trEditedAt === null) return false;
  if (input.translationEditedAt === null) return true;
  return input.translationEditedAt < input.trEditedAt;
}
