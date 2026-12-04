import type { MetadataRoute } from 'next';
import { SITE_URL } from '@/lib/site';

/**
 * Crawlers are welcome on the public site and kept out of the panel, which is
 * a sign-in wall at best and a firm's working screen at worst. The panel also
 * carries `noindex` (app/panel/layout.tsx) for the crawlers that ignore this.
 */
// Built once: the static preview export (STATIC_PREVIEW=1) refuses a metadata
// route that is not explicitly static.
export const dynamic = 'force-static';

export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: '*',
      allow: '/',
      disallow: ['/panel/', '/panel'],
    },
    sitemap: `${SITE_URL}/sitemap.xml`,
    host: SITE_URL,
  };
}
