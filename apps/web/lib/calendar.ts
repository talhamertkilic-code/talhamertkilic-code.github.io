import { CHANGES, CLIENTS, type PublishedChange } from './panel-data';
import { selectRecipients } from './targeting';

/**
 * The compliance calendar, as the panel shows it while it runs on example data.
 *
 * Shaped like `GET /takvim`: each entry is a date one of the firm's regulations
 * sets, with the sentence that set it. The dates below are what
 * `extractDeadlines` in @mr/core reads out of the example texts in
 * `panel-data.ts` - `calendar.test.ts` runs the real reader over those texts and
 * requires exactly these entries, so the screen cannot show a date the product
 * would not find.
 *
 * `TODAY` is fixed for the same reason the API sends `bugun`: "7 gün kaldı"
 * computed from the build machine's clock would be one thing in the prerendered
 * page and another after hydration.
 */

export type EntryKind = 'effective' | 'deadline';
export type EntryBasis = 'explicit_date' | 'publication_date' | 'after_publication' | 'after_effective' | 'following_period';

export interface CalendarEntry {
  changeId: string;
  kind: EntryKind;
  /** `YYYY-MM-DD`. */
  dueOn: string;
  basis: EntryBasis;
  quote: string;
}

export const TODAY = '2026-09-14';

export const CALENDAR_ENTRIES: readonly CalendarEntry[] = [
  {
    changeId: 'd-2',
    kind: 'effective',
    dueOn: '2026-09-09',
    basis: 'publication_date',
    quote: 'Bu Karar yayımı tarihinde yürürlüğe girer.',
  },
  {
    changeId: 'd-5',
    kind: 'effective',
    dueOn: '2026-09-12',
    basis: 'publication_date',
    quote: 'Bu Yönetmelik yayımı tarihinde yürürlüğe girer.',
  },
  {
    changeId: 'd-6',
    kind: 'effective',
    dueOn: '2026-09-13',
    basis: 'publication_date',
    quote: 'Bu Yönetmelik yayımı tarihinde yürürlüğe girer.',
  },
  {
    changeId: 'd-2',
    kind: 'deadline',
    dueOn: '2026-12-31',
    basis: 'explicit_date',
    quote:
      'Sicile kayıtlı veri sorumluları, istisna kapsamına girip girmediklerini değerlendirerek Sicil kayıtlarını 31/12/2026 tarihine kadar günceller.',
  },
  {
    changeId: 'd-1',
    kind: 'effective',
    dueOn: '2027-01-01',
    basis: 'explicit_date',
    quote: 'Bu Yönetmelik 1/1/2027 tarihinde yürürlüğe girer.',
  },
  {
    changeId: 'd-4',
    kind: 'effective',
    dueOn: '2027-01-01',
    basis: 'explicit_date',
    quote: 'Bu Tebliğ 1/1/2027 tarihinde yürürlüğe girer.',
  },
  {
    changeId: 'd-1',
    kind: 'deadline',
    dueOn: '2027-07-01',
    basis: 'after_effective',
    quote:
      'Ödeme hizmeti sağlayıcıları, uzaktan müşteri edinim süreçlerini bu Yönetmeliğin yürürlüğe girdiği tarihten itibaren altı ay içinde 12 nci maddenin üçüncü fıkrasına uygun hâle getirir.',
  },
];

/** A computed date is arithmetic on a period the text gives; the screen asks for it to be checked. */
export function isComputed(basis: EntryBasis): boolean {
  return basis !== 'explicit_date' && basis !== 'publication_date';
}

export const BASIS_LABEL_TR: Record<EntryBasis, string> = {
  explicit_date: 'Tarih metinde yazılı',
  publication_date: 'Yayım tarihi',
  after_publication: 'Yayımdan itibaren süre — hesaplandı',
  after_effective: 'Yürürlükten itibaren süre — hesaplandı',
  following_period: 'Yayımı izleyen dönem — hesaplandı',
};

/** Whole days from `today` to `dueOn`; negative once the date has passed. */
export function daysUntil(dueOn: string, today: string = TODAY): number {
  return Math.round((Date.parse(`${dueOn}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
}

export function relativeDayTr(days: number): string {
  if (days === 0) return 'bugün';
  if (days === 1) return 'yarın';
  if (days === -1) return 'dün';
  if (days < 0) return `${-days} gün önce`;
  if (days < 60) return `${days} gün kaldı`;
  const months = Math.round(days / 30);
  return `yaklaşık ${months} ay kaldı`;
}

export interface CalendarRow extends CalendarEntry {
  change: PublishedChange;
  /** How many clients targeting suggests for the change; 0 for a practice note. */
  recipientCount: number;
}

/** Entries joined to their change, with the recipient count the API returns. */
export function calendarRows(): CalendarRow[] {
  return CALENDAR_ENTRIES.flatMap((entry) => {
    const change = CHANGES.find((c) => c.id === entry.changeId);
    if (!change) return [];
    const recipientCount = selectRecipients(
      { audience: change.suggestedAudience, topics: change.topics, sectors: change.sectors, licenses: change.licenses },
      CLIENTS.map((c) => ({
        id: c.id,
        segments: c.segmentler,
        topicInterests: c.konular,
        sectors: c.sektorler,
        licenses: c.lisanslar,
        optedOut: c.optedOut === true,
        suppressed: false,
      })),
    ).filter((d) => d.matched).length;
    return [{ ...entry, change, recipientCount }];
  });
}

const MONTHS_TR = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];
const MONTHS_SHORT_TR = ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara'];
const WEEKDAYS_TR = ['Pazar', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi'];

/** Date parts computed from the ISO string, not the viewer's time zone. */
export function dateParts(isoDate: string): { day: number; monthTr: string; monthShortTr: string; year: number; weekdayTr: string } {
  const [y, m, d] = isoDate.split('-').map(Number);
  const weekday = new Date(Date.UTC(y ?? 2000, (m ?? 1) - 1, d ?? 1)).getUTCDay();
  return {
    day: d ?? 1,
    monthTr: MONTHS_TR[(m ?? 1) - 1] ?? '',
    monthShortTr: MONTHS_SHORT_TR[(m ?? 1) - 1] ?? '',
    year: y ?? 2000,
    weekdayTr: WEEKDAYS_TR[weekday] ?? '',
  };
}
