/**
 * The public site's languages.
 *
 * Asked for on 2026-09-15: the site in Turkish, English and German, opening in
 * Turkish. Turkish keeps the addresses it has always had (`/`, `/kayit`); the
 * other two live under a prefix (`/en`, `/de`). Nothing is chosen from the
 * browser's language - a Turkish lawyer on an English-language laptop still
 * lands on the Turkish site, and the switch in the bar is one click away.
 *
 * The panel stays Turkish. What a lawyer reads there in English or German is
 * the summaries themselves (lib/translations.ts), not the buttons around them.
 */

export type Locale = 'tr' | 'en' | 'de';

export const LOCALES: readonly Locale[] = ['tr', 'en', 'de'];

/** As the switch in the bar writes them. */
export const LOCALE_SHORT: Record<Locale, string> = { tr: 'TR', en: 'EN', de: 'DE' };
export const LOCALE_NAME: Record<Locale, string> = { tr: 'Türkçe', en: 'English', de: 'Deutsch' };

/** For `Intl` and `<html lang>`. */
export const LOCALE_TAG: Record<Locale, string> = { tr: 'tr-TR', en: 'en-GB', de: 'de-DE' };

/**
 * A path in a language: `/kayit` stays `/kayit` in Turkish and becomes
 * `/en/kayit` in English. A hash is kept where it is: `/#fiyat`, `/en#fiyat`.
 */
export function localePath(locale: Locale, path = '/'): string {
  if (locale === 'tr') return path;
  if (path === '/') return `/${locale}`;
  if (path.startsWith('/#')) return `/${locale}${path.slice(1)}`;
  return `/${locale}${path}`;
}

/** Which language a path is in. Anything not under `/en` or `/de` is Turkish. */
export function localeFromPathname(pathname: string | null | undefined): Locale {
  const first = (pathname ?? '/').split('/')[1];
  return first === 'en' || first === 'de' ? first : 'tr';
}

/** The same page in another language, for the switch: only the prefix changes. */
export function switchLocalePath(pathname: string, to: Locale): string {
  const from = localeFromPathname(pathname);
  const bare = from === 'tr' ? pathname : pathname.slice(from.length + 1) || '/';
  return localePath(to, bare);
}
