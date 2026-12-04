import type { MetadataRoute } from 'next';
import { LEGAL_DOCS } from '@/lib/legal';
import { LEGAL_UPDATED_AT } from '@/lib/company';
import { SOURCES_UPDATED_AT } from '@/lib/product';
import { SITE_URL } from '@/lib/site';

/** Every public page, and nothing behind sign-in. */
// Built once: the static preview export (STATIC_PREVIEW=1) refuses a metadata
// route that is not explicitly static.
export const dynamic = 'force-static';

export default function sitemap(): MetadataRoute.Sitemap {
  const legal = new Date(`${LEGAL_UPDATED_AT}T00:00:00Z`);
  return [
    { url: `${SITE_URL}/`, lastModified: new Date(`${SOURCES_UPDATED_AT}T00:00:00Z`), changeFrequency: 'weekly', priority: 1 },
    { url: `${SITE_URL}/kayit`, changeFrequency: 'monthly', priority: 0.8 },
    { url: `${SITE_URL}/giris`, changeFrequency: 'yearly', priority: 0.3 },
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
