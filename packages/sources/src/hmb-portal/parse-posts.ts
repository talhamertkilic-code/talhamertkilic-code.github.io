import { z } from 'zod';
import { htmlToText, type AnnouncementItem } from '../announcement.js';

/**
 * The Hazine ve Maliye Bakanlığı portal, and MASAK with it.
 *
 * Both sites are the same single-page application over the same WordPress
 * backend, and both were filed under the browser channel: a plain fetch of any
 * page returns 78 characters of shell. Rendering them is how the better route
 * turned up - the application reads its lists from
 * `/portal/v2/posts?category_name=…`, which answers a plain GET with JSON and no
 * cookie. The contract ranks a structured endpoint above a browser, so the
 * browser is not used.
 *
 * It is also cheaper than the page would have been even with a browser. Each
 * post arrives with its full body, so an announcement is read out of the list
 * answer itself - one request per pass per list, rather than one render plus a
 * request per item.
 *
 * `_fields` trims the answer to what is used. Measured 2026-09-12: the proxy
 * honours it, and a poll that asks for less is a kinder poll.
 *
 * External data is validated with zod before it goes anywhere (CLAUDE.md).
 */

export const HMB_PORTAL_FIELDS = 'id,date,slug,title,content';

const renderedSchema = z.object({ rendered: z.string() });

const postSchema = z.object({
  id: z.number(),
  /** Site-local time, to the second. Better evidence for the window learner than a date. */
  date: z.string(),
  slug: z.string().min(1),
  title: renderedSchema,
  content: renderedSchema,
});

const postsSchema = z.array(postSchema);

/** The list request for one category, newest first, trimmed to what we read. */
export function hmbPortalListUrl(origin: string, category: string, perPage = 10): string {
  const url = new URL('/portal/v2/posts', origin);
  url.searchParams.set('per_page', String(perPage));
  url.searchParams.set('page', '1');
  url.searchParams.set('category_name', category);
  url.searchParams.set('_fields', HMB_PORTAL_FIELDS);
  return url.toString();
}

/**
 * Posts to items, with each post's body carried along.
 *
 * The item URL is the public page a lawyer can open - `/duyuru/<slug>` on the
 * institution's own host - not the API address and not WordPress's `link`,
 * which points at an internal `api-masak.hmb.gov.tr` host nobody should be sent
 * to. Measured: the public site links its announcements exactly this way.
 */
export function parseHmbPortalPosts(json: string, publicOrigin: string): AnnouncementItem[] {
  const parsed = postsSchema.safeParse(safeJson(json));
  if (!parsed.success) return [];

  const seen = new Set<string>();
  const items: AnnouncementItem[] = [];

  for (const post of parsed.data) {
    const url = new URL(`/duyuru/${post.slug}`, publicOrigin).toString();
    if (seen.has(url)) continue;
    seen.add(url);

    const title = htmlToText(post.title.rendered).replace(/\s+/g, ' ').trim();
    if (!title) continue;

    items.push({
      title,
      url,
      publishedAt: /^\d{4}-\d{2}-\d{2}/.test(post.date) ? post.date.slice(0, 10) : null,
      officialRef: null,
      unitTr: null,
      isPdf: false,
      inlineHtml: post.content.rendered,
    });
  }

  return items;
}

/**
 * Did the answer come from the posts endpoint?
 *
 * An empty array is a real answer - a category with nothing new - and must not
 * be read as a failure, or a quiet fortnight would open the circuit breaker on
 * a healthy host. What fails is anything that is not an array of posts: an HTML
 * error page, a WAF challenge, a JSON error object.
 */
export function looksLikeHmbPortalPosts(json: string): boolean {
  return postsSchema.safeParse(safeJson(json)).success;
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
