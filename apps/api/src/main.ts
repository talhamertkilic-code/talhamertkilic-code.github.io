import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { loadConfig } from '@mr/core';
import { createDatabase, honourUnsubscribe } from '@mr/db';
import pino from 'pino';
import { createUnsubscribeHandler, type HttpResponse } from './unsubscribe.js';

/**
 * The public HTTP surface. Two endpoints, and no framework for two endpoints.
 *
 * Deliberately small, because everything here is reachable without
 * authentication. The opt-out link has to be: it is printed in an email and
 * clicked by somebody who has no account with us and never will.
 *
 * The Google OAuth flow that connects a firm's mailbox is **not** here yet, and
 * that is a decision rather than an omission. The callback has to bind a grant
 * to the firm that started it, which needs a session, and the AuthProvider this
 * project is designed around does not exist yet. Written without one, anyone
 * could start a flow naming any firm and attach their own mailbox as that firm's
 * sender - so it waits for auth rather than shipping as a hole.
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
