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

const nextConfig: NextConfig = {
  outputFileTracingRoot: workspaceRoot,
  turbopack: {
    root: workspaceRoot,
  },
  ...(STATIC_PREVIEW
    ? {
        output: 'export',
        images: { unoptimized: true },
      }
    : {}),
};

export default nextConfig;
