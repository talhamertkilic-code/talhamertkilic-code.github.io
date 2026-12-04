/**
 * Weeks as a firm counts them: Monday to Sunday, in Istanbul.
 *
 * Worked on YYYY-MM-DD strings rather than on `Date` objects in the viewer's
 * zone, so a draft approved at 01:30 on a Monday in Istanbul belongs to that
 * Monday's week on a laptop set to London as well.
 */

export function istanbulDay(iso: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Istanbul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(iso));
}

function utc(day: string): Date {
  return new Date(`${day}T00:00:00Z`);
}

function toDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function addDays(day: string, n: number): string {
  const d = utc(day);
  d.setUTCDate(d.getUTCDate() + n);
  return toDay(d);
}

/** The Monday of the week `day` falls in. */
export function mondayOf(day: string): string {
  const weekday = (utc(day).getUTCDay() + 6) % 7; // Monday = 0
  return addDays(day, -weekday);
}

const MONTHS_TR = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];
const MONTHS_EN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MONTHS_DE = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];

/** "7–13 Eylül 2026", "28 Eylül – 4 Ekim 2026", "29 Aralık 2025 – 4 Ocak 2026". */
export function weekLabel(monday: string, language: 'tr' | 'en' | 'de' = 'tr'): string {
  const months = language === 'tr' ? MONTHS_TR : language === 'de' ? MONTHS_DE : MONTHS_EN;
  // German days are ordinals: "7.–13. September 2026".
  const dot = language === 'de' ? '.' : '';
  const sunday = addDays(monday, 6);
  const [y1, m1, d1] = monday.split('-').map(Number) as [number, number, number];
  const [y2, m2, d2] = sunday.split('-').map(Number) as [number, number, number];
  if (y1 !== y2) return `${d1}${dot} ${months[m1 - 1]} ${y1} – ${d2}${dot} ${months[m2 - 1]} ${y2}`;
  if (m1 !== m2) return `${d1}${dot} ${months[m1 - 1]} – ${d2}${dot} ${months[m2 - 1]} ${y2}`;
  return `${d1}${dot}–${d2}${dot} ${months[m2 - 1]} ${y2}`;
}
