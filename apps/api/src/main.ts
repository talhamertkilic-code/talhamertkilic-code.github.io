import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createSupabaseAuthProvider, decodeEncryptionKey, loadConfig } from '@mr/core';
import { createDatabase, honourUnsubscribe } from '@mr/db';
import pino from 'pino';
import {
  authErrorResponse,
  completeGoogleFlow,
  disconnectMailbox,
  startGoogleFlow,
  type OAuthDeps,
} from './oauth-routes.js';
import { createUnsubscribeHandler, type HttpResponse } from './unsubscribe.js';

/**
 * The public HTTP surface. Two endpoints, and no framework for two endpoints.
 *
 * Deliberately small, because everything here is reachable without
 * authentication. The opt-out link has to be: it is printed in an email and
 * clicked by somebody who has no account with us and never will.
 *
 * The mailbox routes are the exception: they authenticate. Starting a flow needs
 * the firm owner's bearer token, and the callback - which arrives from Google
 * with no session at all - is bound to a firm only by a single-use state. See
 * oauth-routes.ts for why that state is treated as a credential.
 */

const config = loadConfig();
const logger = pino({ level: config.LOG_LEVEL });

// The RLS-bound connection for anything serving a request. The unsubscribe path
// is the exception that proves it: it has no tenant context because the person
// clicking has no account, so it goes through a single owner-side function that
// resolves the token to exactly one recipient row and touches nothing else.
const db = createDatabase({
  ownerUrl: config.DATABASE_URL,
  ...(config.DATABASE_URL_APP ? { appUrl: config.DATABASE_URL_APP } : {}),
});

const unsubscribe = createUnsubscribeHandler({
  honour: (token) => honourUnsubscribe(db.owner, token),
  log: (event) => logger.info(event),
});

/**
 * Sending configuration, resolved once at boot.
 *
 * Null when a deployment has not been given the Google client or the encryption
 * key - which is a valid way to run this: the whole Solo package needs neither.
 * The routes then answer 501 rather than half-working.
 */
const oauth: OAuthDeps | null =
  config.GOOGLE_OAUTH_CLIENT_ID && config.GOOGLE_OAUTH_CLIENT_SECRET &&
  config.TOKEN_ENCRYPTION_KEY && config.SUPABASE_JWT_SECRET
    ? {
        // The RLS-bound connection: these routes act for a signed-in user, so
        // every query they make must be decided by row-level security rather
        // than by this code being careful.
        db: db.app,
        auth: createSupabaseAuthProvider({ jwtSecret: config.SUPABASE_JWT_SECRET }),
        clientId: config.GOOGLE_OAUTH_CLIENT_ID,
        clientSecret: config.GOOGLE_OAUTH_CLIENT_SECRET,
        // Must match the Google console entry character for character.
        redirectUri: `${config.PUBLIC_BASE_URL.replace(/\/+$/, '')}/oauth/google/callback`,
        appUrl: config.PUBLIC_BASE_URL,
        encryptionKey: decodeEncryptionKey(config.TOKEN_ENCRYPTION_KEY),
        log: (event) => logger.info(event),
      }
    : null;

if (!oauth) {
  logger.warn(
    'mailbox connection is disabled: GOOGLE_OAUTH_CLIENT_ID, GOOGLE_OAUTH_CLIENT_SECRET, ' +
      'TOKEN_ENCRYPTION_KEY and SUPABASE_JWT_SECRET are all required',
  );
}

function send(res: ServerResponse, response: HttpResponse): void {
  res.writeHead(response.status, {
    'Content-Type': response.contentType,
    // Nothing here is worth caching, and an unsubscribe page cached by a shared
    // proxy would be shown to the wrong person.
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    ...response.headers,
  });
  res.end(response.body);
}

async function route(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
  const method = req.method ?? 'GET';

  if (url.pathname === '/saglik') {
    // Watched externally: an alerting system inside the thing it monitors cannot
    // report its own death.
    send(res, { status: 200, contentType: 'application/json', body: '{"ok":true}' });
    return;
  }

  const unsubscribeMatch = /^\/abonelik\/([^/]+)$/.exec(url.pathname);
  if (unsubscribeMatch?.[1]) {
    send(res, await unsubscribe(method, decodeURIComponent(unsubscribeMatch[1])));
    return;
  }

  if (url.pathname.startsWith('/oauth/google')) {
    if (!oauth) {
      send(res, {
        status: 501,
        contentType: 'application/json; charset=utf-8',
        body: JSON.stringify({ error: 'Posta kutusu bağlama bu kurulumda yapılandırılmamış.' }),
      });
      return;
    }

    try {
      if (url.pathname === '/oauth/google/start' && method === 'POST') {
        send(res, await startGoogleFlow(oauth, req.headers.authorization));
        return;
      }
      // GET, because Google redirects a browser here. It is the one endpoint
      // that acts on a GET, and the single-use state is what makes that safe:
      // a link scanner following it burns a state rather than connecting anything.
      if (url.pathname === '/oauth/google/callback' && method === 'GET') {
        send(
          res,
          await completeGoogleFlow(oauth, {
            code: url.searchParams.get('code') ?? undefined,
            state: url.searchParams.get('state') ?? undefined,
            error: url.searchParams.get('error') ?? undefined,
          }),
        );
        return;
      }
      if (url.pathname === '/oauth/google/disconnect' && method === 'POST') {
        send(res, await disconnectMailbox(oauth, req.headers.authorization));
        return;
      }
    } catch (error) {
      const response = authErrorResponse(error);
      if (response) {
        send(res, response);
        return;
      }
      throw error;
    }
  }

  send(res, { status: 404, contentType: 'text/plain; charset=utf-8', body: 'Bulunamadı' });
}

const server = createServer((req, res) => {
  route(req, res).catch((error: unknown) => {
    logger.error({ err: String(error), path: req.url }, 'request failed');
    // Never the underlying message: it can name a table or a token.
    send(res, { status: 500, contentType: 'text/plain; charset=utf-8', body: 'Beklenmeyen hata' });
  });
});

server.listen(config.API_PORT, config.API_HOST, () => {
  logger.info({ port: config.API_PORT, host: config.API_HOST }, 'api started');
});

async function shutdown(signal: string): Promise<void> {
  logger.info({ signal }, 'shutting down');
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await db.close();
  process.exit(0);
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
