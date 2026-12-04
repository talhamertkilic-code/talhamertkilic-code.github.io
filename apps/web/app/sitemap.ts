import type { MetadataRoute } from 'next';
import { GUIDES } from '@/lib/guides';
import { LEGAL_DOCS } from '@/lib/legal';
import { LEGAL_UPDATED_AT } from '@/lib/company';
import { SOURCES_UPDATED_AT } from '@/lib/product';
import { SITE_URL } from '@/lib/site';
import { LOCALES, localePath } from '@/lib/i18n';

/** Every public page, and nothing behind sign-in. */
// Built once: the static preview export (STATIC_PREVIEW=1) refuses a metadata
// route that is not explicitly static.
export const dynamic = 'force-static';

export default function sitemap(): MetadataRoute.Sitemap {
  const legal = new Date(`${LEGAL_UPDATED_AT}T00:00:00Z`);
  return [
    // The landing page in each language, each listing the other two so a
    // crawler sees them as one page rather than three similar ones.
    ...LOCALES.map((locale) => ({
      url: `${SITE_URL}${localePath(locale)}`,
      lastModified: new Date(`${SOURCES_UPDATED_AT}T00:00:00Z`),
      changeFrequency: 'weekly' as const,
      priority: locale === 'tr' ? 1 : 0.9,
      alternates: {
        languages: Object.fromEntries(LOCALES.map((l) => [l, `${SITE_URL}${localePath(l)}`])),
      },
    })),
    { url: `${SITE_URL}/kayit`, changeFrequency: 'monthly', priority: 0.8 },
    // The guides: the pages that answer a query rather than sell, and the only
    // ones besides the landing page written to be found by someone who has
    // never heard the name.
    ...GUIDES.map((guide) => ({
      url: `${SITE_URL}${guide.href}`,
      lastModified: new Date(`${SOURCES_UPDATED_AT}T00:00:00Z`),
      changeFrequency: 'monthly' as const,
      priority: 0.7,
    })),
    { url: `${SITE_URL}/guvenlik`, lastModified: legal, changeFrequency: 'monthly', priority: 0.6 },
    { url: `${SITE_URL}/iletisim`, lastModified: legal, changeFrequency: 'yearly', priority: 0.5 },
    { url: `${SITE_URL}/yasal`, lastModified: legal, changeFrequency: 'monthly', priority: 0.4 },
    ...LEGAL_DOCS.map((doc) => ({
      url: `${SITE_URL}${doc.href}`,
      lastModified: legal,
      changeFrequency: 'monthly' as const,
      priority: 0.4,
    })),
  ];
}
