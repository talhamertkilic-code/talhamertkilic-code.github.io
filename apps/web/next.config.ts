import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { NextConfig } from 'next';

/**
 * This app lives in an npm workspace, and npm hoists shared dependencies (Next
 * itself included) up to the monorepo's root `node_modules` rather than
 * duplicating them here. Turbopack's default root is this directory, so left
 * unset it looks for `next/package.json` beside itself, does not find it, and
 * refuses to build - which only ever surfaces once something builds this app
 * outside the workspace root, e.g. a deploy sandbox.
 */
const workspaceRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/**
 * Static export for preview deploys.
 *
 * Nothing in this app reads a request, a cookie, or a database yet - every
 * page is data from lib/product.ts and lib/panel-data.ts, prerendered. A plain
 * static export sidesteps Next's server-file tracing entirely, which is where
 * a hoisted monorepo confuses Vercel's build sandbox. Revisit this once a page
 * needs a live request (the real /taslaklar fetch, auth) rather than the
 * stand-in data it renders today.
 */
const STATIC_PREVIEW = process.env.STATIC_PREVIEW === '1';

/**
 * Security headers on every page. Found missing in the 2026-09-13 security
 * review: the API sent them, the site and panel sent none.
 *
 * The Content-Security-Policy is deliberately the part that cannot break a Next
 * page - no framing, no `<base>` rewrite, no plugins, forms only to ourselves -
 * and leaves script and style sources alone. A strict script policy needs a
 * nonce per request, which belongs with the real authentication work; a strict
 * policy without one would block Next's own inline hydration and ship a blank
 * page.
 *
 * Not applied in the static preview: an exported site has no server to send
 * headers, and `next build` refuses `headers()` alongside `output: 'export'`.
 */
const SECURITY_HEADERS = [
  { key: 'Content-Security-Policy', value: "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'" },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), usb=()' },
  { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains' },
];

/**
 * Addresses the API prints for the outside world, on the site's origin.
 *
 * `PUBLIC_BASE_URL` is one origin for both halves: the crawler's X-Crawler-Info
 * header points at `/bot`, every client email's unsubscribe link at
 * `/abonelik/<token>`, and Google and Microsoft return from consent to
 * `/auth/google/callback` and `/auth/microsoft/callback`. Those are answered by apps/api, so when the site
 * serves that origin it hands them over - otherwise the identity page an
 * institution checks, and the opt-out a client clicks, are 404s.
 *
 * `API_ORIGIN` is where the API listens (e.g. https://api.mevzudar.com). Unset,
 * nothing is proxied, which is right for a site running alone.
 */
const API_ORIGIN = process.env.API_ORIGIN?.replace(/\/+$/, '');

/**
 * Two paths the API and the worker send people to, which are pages here.
 *
 * Every lawyer notification - pending drafts, deadline reminders and, since
 * 2026-09-26, a followed law whose text changed - carries
 * `/ayarlar/bildirimler` as its "change these settings" link and as its
 * List-Unsubscribe header. `/ayarlar/posta` was where the OAuth callback
 * returned; the mailbox is connected in the panel now, but the path stays
 * because it is in emails that have already been sent.
 *
 * Both were 404s on the site until the 2026-09-13 frontend pass. They are
 * redirects rather than moved routes for the same reason: an address in a sent
 * email cannot be edited afterwards.
 */
const REDIRECTS = [
  { source: '/ayarlar/bildirimler', destination: '/panel/hesap#bildirimler', permanent: false },
  { source: '/ayarlar/posta', destination: '/panel/ayarlar', permanent: false },
];

const nextConfig: NextConfig = {
  /**
   * One variable for both directions.
   *
   * `API_ORIGIN` already decides what gets proxied; passing it through as
   * `NEXT_PUBLIC_API_ORIGIN` means the browser's own calls go to the same place,
   * from the same setting. Two variables drifted apart once and the drift was
   * invisible: the client fell back to the site's own origin and posted
   * registrations to a Next page route, which answered 200.
   */
  ...(API_ORIGIN ? { env: { NEXT_PUBLIC_API_ORIGIN: API_ORIGIN } } : {}),

  // Which framework served the page is nobody's business.
  poweredByHeader: false,
  outputFileTracingRoot: workspaceRoot,
  turbopack: {
    root: workspaceRoot,
  },
  ...(STATIC_PREVIEW
    ? {
        output: 'export',
        images: { unoptimized: true },
      }
    : {
        async headers() {
          return [{ source: '/:path*', headers: SECURITY_HEADERS }];
        },
        async redirects() {
          return REDIRECTS;
        },
        async rewrites() {
          if (!API_ORIGIN) return [];
          return [
            { source: '/bot', destination: `${API_ORIGIN}/bot` },
            { source: '/abonelik/:token', destination: `${API_ORIGIN}/abonelik/:token` },
            // The two OAuth callbacks that used to be here went with the API
            // routes behind them on 2026-09-25. A rewrite to an endpoint that no
            // longer exists answers 404 through a proxy rather than at the door,
            // which is a slower way to learn the same thing.
            // The compliance calendar's subscription address, which calendar apps fetch.
            { source: '/takvim/ics/:token', destination: `${API_ORIGIN}/takvim/ics/:token` },
          ];
        },
      }),
};

export default nextConfig;
