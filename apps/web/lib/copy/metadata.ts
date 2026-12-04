import type { Metadata } from 'next';
import { COPY, copyFor } from './index';
import { LOCALES, localePath, type Locale } from '../i18n';
import { SITE_URL } from '../site';

/**
 * The landing page's head, in one of three languages.
 *
 * The `languages` map is the part that matters. Only a root layout may set
 * `<html lang>`, and this app has one shared Turkish root layout, so the
 * annotation a crawler reads for language targeting is `hreflang` - and it has
 * to be reciprocal: all three pages list all three, or a search engine treats
 * them as unrelated pages that happen to say similar things. `x-default` is
 * the Turkish page, which is where a reader with no preference should land.
 *
 * The title is absolute so the root layout's "%s · Mevzudar" template does not
 * append the brand to a title that already carries it.
 */
export function landingMetadata(locale: Locale): Metadata {
  const copy = copyFor(locale);
  const languages = Object.fromEntries([
    ...LOCALES.map((l) => [l, `${SITE_URL}${localePath(l)}`]),
    ['x-default', `${SITE_URL}/`],
  ]);

  return {
    title: { absolute: copy.meta.title },
    description: copy.meta.description,
    alternates: { canonical: `${SITE_URL}${localePath(locale)}`, languages },
    openGraph: {
      type: 'website',
      siteName: 'Mevzudar',
      url: `${SITE_URL}${localePath(locale)}`,
      locale: copy.meta.ogLocale,
      alternateLocale: LOCALES.filter((l) => l !== locale).map((l) => COPY[l].meta.ogLocale),
      title: copy.meta.title,
      description: copy.meta.ogDescription,
    },
    twitter: {
      card: 'summary_large_image',
      title: copy.meta.title,
      description: copy.meta.ogDescription,
    },
  };
}
