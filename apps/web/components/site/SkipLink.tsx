'use client';

import { usePathname } from 'next/navigation';
import { localeFromPathname } from '@/lib/i18n';

/**
 * The keyboard's first stop, in the language of the page it is standing on.
 *
 * It lives in the root layout, which has no locale of its own - the layout is
 * shared by all three - so the word is chosen from the path. These three
 * strings are the only copy outside `lib/copy`: the dictionary cannot be
 * imported here without putting all three languages into the bundle of every
 * page, for one word.
 */
const SKIP = {
  tr: 'İçeriğe geç',
  en: 'Skip to content',
  de: 'Zum Inhalt springen',
} as const;

export function SkipLink() {
  const locale = localeFromPathname(usePathname());
  return (
    <a
      href="#icerik"
      lang={locale}
      className="sr-only z-[100] rounded-full bg-white px-5 py-3 text-[14px] font-semibold text-ink-900 focus:not-sr-only focus:fixed focus:left-4 focus:top-4"
    >
      {SKIP[locale]}
    </a>
  );
}
