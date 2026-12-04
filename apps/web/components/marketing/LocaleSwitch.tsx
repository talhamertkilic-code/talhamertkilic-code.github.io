'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { LOCALES, LOCALE_NAME, LOCALE_SHORT, localeFromPathname, switchLocalePath } from '@/lib/i18n';

/**
 * TR · EN · DE, on the page the reader is already on.
 *
 * Three short links rather than a dropdown: a menu costs a click to discover
 * and another to use, and there are only three. The current one is marked and
 * still a link to itself, so the row does not reflow when the language changes.
 *
 * `usePathname` rather than a prop, because the bar sits on the legal pages and
 * the auth pages too - the switch has to stay on the page it is standing on.
 *
 * It appears twice: in the bar, where it is hidden on a narrow screen for
 * room, and inside the mobile sheet, which is the only place a phone can
 * reach it.
 */
export function LocaleSwitch({
  label,
  variant = 'bar',
  onNavigate,
}: {
  label: string;
  variant?: 'bar' | 'sheet';
  onNavigate?: () => void;
}) {
  const pathname = usePathname() ?? '/';
  const current = localeFromPathname(pathname);

  if (variant === 'sheet') {
    return (
      <nav aria-label={label} className="flex items-center gap-1 py-3.5">
        {LOCALES.map((locale) => (
          <Link
            key={locale}
            href={switchLocalePath(pathname, locale)}
            hrefLang={locale}
            lang={locale}
            onClick={onNavigate}
            aria-current={locale === current ? 'true' : undefined}
            className={`rounded-full border px-3.5 py-1.5 text-[13px] font-medium transition-colors duration-300 ${
              locale === current
                ? 'border-white/25 bg-white/[0.08] text-text-on-ink'
                : 'border-white/10 text-text-on-ink-muted'
            }`}
          >
            {LOCALE_NAME[locale]}
          </Link>
        ))}
      </nav>
    );
  }

  return (
    <nav aria-label={label} className="mr-1 hidden items-center gap-0.5 sm:flex">
      {LOCALES.map((locale) => (
        <Link
          key={locale}
          href={switchLocalePath(pathname, locale)}
          hrefLang={locale}
          lang={locale}
          aria-current={locale === current ? 'true' : undefined}
          title={LOCALE_NAME[locale]}
          className={`rounded-full px-2 py-1.5 text-[12px] font-medium tracking-[0.06em] transition-colors duration-300 ${
            locale === current
              ? 'text-text-on-ink'
              : 'text-text-on-ink-muted/70 hover:text-text-on-ink'
          }`}
        >
          {LOCALE_SHORT[locale]}
        </Link>
      ))}
    </nav>
  );
}
