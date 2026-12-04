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

/**
 * A preview build shown to someone - or read for them by an assistant, whose
 * fetcher honours this file - may open the panel, which runs on example data.
 * Read at build time; never set for the real site, where the panel is a
 * firm's working screen.
 */
const OPEN_PANEL = process.env.PREVIEW_OPEN_PANEL === '1';

export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: '*',
      allow: '/',
      disallow: OPEN_PANEL ? [] : ['/panel/', '/panel'],
    },
    sitemap: `${SITE_URL}/sitemap.xml`,
    host: SITE_URL,
  };
}
