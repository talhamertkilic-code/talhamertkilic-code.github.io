import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import {
  RATE_LIMITS,
  clientAddress,
  SENSITIVE_KEYS,
  loggableError,
  createPasswordAuthProvider,
  createRateLimiter,
  decodeEncryptionKey,
  loadConfig,
  type RateLimitRule,
} from '@mr/core';
import {
  assertRlsIsEnforced,
  createDatabase,
  honourUnsubscribe,
  startOperatorNoteCourier,
} from '@mr/db';
import { parseChatIds, sendToAll } from '@mr/alerts';
import { CRAWLER_UA } from '@mr/fetcher';
import { botPage } from './bot-page.js';
import pino from 'pino';
import { authErrorResponse } from './authenticate.js';
import {
  deleteMailbox,
  getMailbox,
  postMailboxDetect,
  postMailboxTest,
  putMailbox,
  type MailboxDeps,
} from './mailbox-routes.js';
import {
  postChangePassword,
  postRecoverPassword,
  postRefresh,
  postRegister,
  postRequestPasswordReset,
  postResetPasswordWithCode,
  postSignIn,
  postSignOut,
  type AuthRoutesDeps,
} from './auth-routes.js';
import { createLegalRoutes, type LegalDeps } from './legal-routes.js';
import { createDsrRequest, eraseSubject, exportSubject, type DsrDeps } from './dsr-routes.js';
import {
  getDraft,
  getDraftInbox,
  patchDraft,
  postApproveDraft,
  postDiscardDraft,
  postDraftRecipient,
  patchDraftTranslation,
  TRANSLATION_PATHS,
  postDraftTranslation,
  type DraftDeps,
} from './draft-routes.js';
import {
  deleteClient,
  getClients,
  patchClient,
  postClient,
  postClientImport,
  type ClientDeps,
} from './client-routes.js';
import {
  deleteCalendarFeed,
  getCalendar,
  getCalendarIcs,
  postCalendarFeed,
  type CalendarDeps,
} from './calendar-routes.js';
import {
  getDomainSettings,
  putDomainSettings,
  verifyDomain,
  type DomainDeps,
} from './domain-routes.js';
import {
  getNotificationSettings,
  patchNotificationSettings,
} from './notification-routes.js';
import { getRelevance, patchRelevanceRule, postRelevanceDecision } from './relevance-routes.js';
import { getDeliverySettingsRoute, patchDeliverySettingsRoute } from './delivery-settings-routes.js';
import { deleteWatchedLaw, getWatchList, postWatchedLaw } from './watch-routes.js';
import { getLegislationUpdates } from './legislation-routes.js';
import { getMe, type OnboardingDeps } from './onboarding-routes.js';
import { patchPlan } from './plan-routes.js';
import { deleteAccount } from './account-routes.js';
import { getOperations, permittedOrigin } from './operations-routes.js';
import {
  deleteInvitation,
  deleteMember,
  getMembers,
  getPartnerInquiries,
  patchMemberRole,
  postAcceptInvitation,
  postInvite,
  postMemberPasswordReset,
  postPartnerInquiry,
  type MemberDeps,
} from './member-routes.js';
import { createUnsubscribeHandler, type HttpResponse } from './unsubscribe.js';
import { loggablePath } from './loggable-path.js';

/**
 * The public HTTP surface. Two endpoints, and no framework for two endpoints.
 *
 * Deliberately small, because everything here is reachable without
 * authentication. The opt-out link has to be: it is printed in an email and
 * clicked by somebody who has no account with us and never will.
 *
 * Signing in is the other unauthenticated surface, and it is small on purpose:
 * register, sign in, refresh, sign out, recover. Everything else resolves a
 * membership first. See auth-routes.ts for why the refusals are all one message.
 */

const config = loadConfig();
/**
 * Last lock on the log line.
 *
 * Every call site here is written not to log an address or a token, and one of
 * them will be wrong one day - the calendar token and a failing query's
 * parameters both reached the log that way (2026-09-20). `SENSITIVE_KEYS` was
 * written for this and had never been wired to anything, so a field named
 * `email` printed itself. Now it cannot, whoever writes the next log line.
 */
const REDACT_PATHS = [
  ...SENSITIVE_KEYS,
  ...SENSITIVE_KEYS.map((key) => `*.${key}`),
  ...SENSITIVE_KEYS.map((key) => `*.*.${key}`),
];

const logger = pino({
  level: config.LOG_LEVEL,
  redact: { paths: REDACT_PATHS, censor: '<gizli>' },
});

// The RLS-bound connection for anything serving a request. The unsubscribe path
// is the exception that proves it: it has no tenant context because the person
// clicking has no account, so it goes through a single owner-side function that
// resolves the token to exactly one recipient row and touches nothing else.
// Three per pool (owner and mr_app): with the worker's five that is eleven of
// the session pooler's fifteen, leaving room for ops:status, db:audit and a
// migration. Moving the API to the transaction pooler is a separate decision.
const db = createDatabase({
  ownerUrl: config.DATABASE_URL,
  ...(config.DATABASE_URL_APP ? { appUrl: config.DATABASE_URL_APP } : {}),
  max: 3,
});

const unsubscribe = createUnsubscribeHandler({
  honour: (token) => honourUnsubscribe(db.owner, token),
  log: (event) => logger.info(event),
});

/**
 * How access tokens are verified.
 *
 * Ours since 2026-09-25: one secret, signing and verifying in the same process.
 * There is no project reference and no JWKS endpoint, because there is no third
 * party left in the sign-in path - which is what made identity portable to
 * Turkey along with the rest of the data (CLAUDE.md).
 */
const auth = config.AUTH_JWT_SECRET
  ? createPasswordAuthProvider({ secret: config.AUTH_JWT_SECRET })
  : null;

if (!auth) {
  logger.warn('Authentication is disabled: AUTH_JWT_SECRET is required to sign and verify access tokens');
}

/**
 * Registering and signing in.
 *
 * Two connections, and the split is the point: anything a signed-in person does
 * goes through mr_app, where row-level security decides, and the three calls
 * made before anybody is signed in go through the owner connection, because at
 * that moment there is no member and no tenant to scope to.
 */
const authRoutes: AuthRoutesDeps | null = auth
  ? {
      db: db.app,
      ownerDb: db.owner,
      auth,
      secret: config.AUTH_JWT_SECRET as string,
      log: (event) => logger.info(event),
    }
  : null;

/**
 * The firm's sending mailbox, over SMTP.
 *
 * Null when the deployment has no encryption key, which is a valid way to run
 * this for a deployment that only reads and summarises. The routes then answer 501
 * rather than half-working - and storing a mailbox password without a key to
 * seal it is the one thing that must never be the fallback.
 */
const mailbox: MailboxDeps | null =
  auth && config.TOKEN_ENCRYPTION_KEY
    ? {
        // The RLS-bound connection: these routes act for a signed-in user, so
        // every query they make must be decided by row-level security rather
        // than by this code being careful.
        db: db.app,
        auth,
        encryptionKey: decodeEncryptionKey(config.TOKEN_ENCRYPTION_KEY),
        log: (event) => logger.info(event),
        // Production connects only to a real mail server: one of the four SMTP
        // ports, and not an address on this machine's own network. Lifted outside
        // production for the local SMTP server the tests talk to.
        allowUnsafeSmtpTarget: config.NODE_ENV !== 'production',
      }
    : null;

if (!mailbox) {
  logger.warn(
    'Client mailbox connection is disabled: TOKEN_ENCRYPTION_KEY and AUTH_JWT_SECRET are both required',
  );
}

/** The legal texts and the register of who accepted them. */
const legal: LegalDeps | null = auth
  ? {
      db: db.app,
      auth,
      publicBaseUrl: config.PUBLIC_BASE_URL,
      log: (event) => logger.info(event),
    }
  : null;

const legalRoutes = legal ? createLegalRoutes(legal) : null;

/**
 * KVKK tooling for the firm to answer its own clients.
 *
 * Available whenever authentication is configured, independently of whether
 * sending is: a firm that never added a client has nothing to export, but a firm
 * whose subscription lapsed still has to be able to answer requests about the
 * clients it used to have.
 */
const dsr: DsrDeps | null = auth
  ? { db: db.app, auth, log: (event) => logger.info(event) }
  : null;

/**
 * One source flooding an endpoint.
 *
 * In process, so behind two API instances the effective limit doubles. That is
 * acceptable for what it defends against and useless as a security boundary, so
 * nothing here is the only reason anything is safe - the unsubscribe token is a
 * random uuid, every authenticated route checks a role, and the database
 * enforces tenant isolation on its own.
 */
const rateLimiter = createRateLimiter();

/**
 * Who may read /operasyon from a browser: the site's own origin, anything in
 * OPS_ALLOWED_ORIGINS (the operations panel if it lives elsewhere), and in
 * development any localhost port - the local panel runs on 3100 against an API
 * on 3000. In production localhost is not on the list.
 */
/**
 * The API's own settings, as the operations panel shows them: flags, never
 * values. Whether sign-in is configured, whether a firm can connect a mailbox,
 * whether rate limits trust a proxy - the questions an operator asks first when
 * something about signing in or sending looks wrong.
 */
const apiStartedAt = new Date().toISOString();
function apiReport(): Record<string, unknown> {
  return {
    startedAt: apiStartedAt,
    nodeEnv: config.NODE_ENV,
    signIn: authRoutes !== null,
    clientMailbox: mailbox !== null,
    trustProxy: config.TRUST_PROXY,
    separateAppRole: config.DATABASE_URL_APP !== undefined,
  };
}

/**
 * The origins the panel is served from.
 *
 * The site and the API are different origins by design - `mevzudar.com` and
 * `api.mevzudar.com` - so every call the panel makes is cross-origin and needs a
 * header saying so. There was none: only `/operasyon` had CORS, and measured in a
 * browser on 2026-09-26 the registration POST to `/kayit` was blocked at the
 * preflight with "No 'Access-Control-Allow-Origin' header is present". Nothing in
 * the panel could have worked in production.
 *
 * Same allowlist shape as the operations board, and the same rule: an origin is
 * echoed back only if it is on the list. Never `*` - these responses carry session
 * tokens, and a wildcard would let any page on the internet read them.
 */
const panelCors = {
  allowedOrigins: [
    new URL(config.PUBLIC_BASE_URL).origin,
    ...(config.WEB_ALLOWED_ORIGINS ?? '')
      .split(',')
      .map((o) => o.trim().replace(/\/+$/, ''))
      .filter((o) => o.length > 0),
  ],
  // Any localhost port outside production, so `next dev` on 3000 reaches an API
  // on 3001 without a second setting.
  allowLocalhost: config.NODE_ENV !== 'production',
};

const operationsCors = {
  allowedOrigins: [
    new URL(config.PUBLIC_BASE_URL).origin,
    ...(config.OPS_ALLOWED_ORIGINS ?? '')
      .split(',')
      .map((o) => o.trim().replace(/\/+$/, ''))
      .filter((o) => o.length > 0),
  ],
  allowLocalhost: config.NODE_ENV !== 'production',
};

// Without this the key map grows once per distinct address forever, turning the
// defence against flooding into a way to exhaust memory.
const rateLimitSweep = setInterval(() => {
  const dropped = rateLimiter.sweep();
  if (dropped > 0) logger.debug({ dropped, tracked: rateLimiter.size }, 'rate limit swept');
}, 600_000);
rateLimitSweep.unref();

/**
 * The API carries the watchman's notes when the worker cannot.
 *
 * `app.watchdog_run` writes a note whenever the system stops working, and the
 * commonest way for it to stop working is the worker dying. So the alarm about
 * a dead worker must not need the worker to deliver it. Both processes run this
 * courier and claim notes with SKIP LOCKED: the worker takes them in the
 * ordinary case, this one takes them when there is no worker left to.
 *
 * It uses the app connection, which is mr_app. `app.claim_operator_notes` and
 * `app.settle_operator_note` are the only two functions granted to it for this,
 * and neither can read anything but the notice text - which carries no tenant
 * data by construction.
 */
const operatorChatIds = parseChatIds(config.TELEGRAM_CHAT_IDS);
const noteCourier =
  config.TELEGRAM_BOT_TOKEN && operatorChatIds.length > 0
    ? startOperatorNoteCourier({
        db: db.app,
        send: async (text) => {
          const results = await sendToAll(
            { botToken: config.TELEGRAM_BOT_TOKEN as string, chatIds: operatorChatIds },
            text,
          );
          // One reachable phone is a delivered alarm. Marking it failed because
          // a second chat is unreachable would send it again to the first.
          const ok = results.some((r) => r.ok);
          const detail = ok
            ? undefined
            : results.map((r) => `${r.chatId}: ${r.error ?? 'bilinmiyor'}`).join('; ');
          return { ok, detail };
        },
        log: (event) => logger.info(event),
      })
    : null;

if (!noteCourier) {
  logger.warn(
    'no operator note courier: TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_IDS are unset, so watchman notices stay in the outbox',
  );
}

/**
 * X-Forwarded-For is believed only when a proxy is actually in front.
 *
 * A header anyone can set is a rate-limit key anyone can rotate; trusting it
 * without a proxy is the same as having no limiter while appearing to have one.
 */
const TRUST_PROXY = config.TRUST_PROXY;

function limited(
  req: IncomingMessage,
  rule: RateLimitRule,
  scope: string,
  key?: string,
): HttpResponse | null {
  const identity = key ?? clientAddress(req.headers, req.socket.remoteAddress, { trustProxy: TRUST_PROXY });
  const decision = rateLimiter.check(`${scope}:${identity}`, rule);
  if (decision.allowed) return null;

  logger.warn({ scope, path: loggablePath(req.url) }, 'rate limited');
  return {
    status: 429,
    contentType: 'application/json; charset=utf-8',
    body: JSON.stringify({ error: 'Çok fazla istek. Lütfen biraz sonra tekrar deneyin.' }),
    headers: { 'Retry-After': String(decision.retryAfterSeconds) },
  };
}

/**
 * The authenticated product surface: the lawyer's drafts and the firm's client
 * list. Both need the same thing the KVKK routes do - a verified token and an
 * RLS-bound connection - so they share the configuration.
 */
const product: (DraftDeps & ClientDeps & OnboardingDeps & CalendarDeps) | null = auth
  ? {
      db: db.app,
      auth,
      publicBaseUrl: config.PUBLIC_BASE_URL,
      contact: {
        email: config.CONTACT_EMAIL,
        instagram: config.CONTACT_INSTAGRAM_URL,
      },
      log: (event) => logger.info(event),
    }
  : null;

/**
 * The firm's own domain for opt-out links.
 *
 * The CNAME target is a host of ours that serves the same unsubscribe route, so
 * a firm's `bildirim.buro.av.tr` reaches the same handler. `ourHost` is passed
 * separately so a firm cannot "verify" by pointing its record back at us.
 */
const domainSettings: DomainDeps | null = product
  ? {
      db: product.db,
      auth: product.auth,
      cnameTarget: `abonelik.${new URL(config.PUBLIC_BASE_URL).hostname}`,
      ourHost: new URL(config.PUBLIC_BASE_URL).hostname,
      log: (event) => logger.info(event),
    }
  : null;

/**
 * The people in a firm.
 *
 * `publicBaseUrl` is where an invitation link points, and the panel's own
 * origin: the owner receives the link and passes it on themselves, because our
 * outbound mail is deliberately off.
 *
 * Accepting runs on the owner connection rather than `db.app`. The person
 * accepting has no membership yet, so there is no tenant context to set and the
 * invitation row is invisible to any policy-scoped query; every check lives
 * inside `app.accept_invitation`, which is SECURITY DEFINER for that reason.
 */
const members: MemberDeps | null = auth
  ? {
      db: db.app,
      acceptDb: db.owner,
      auth,
      publicBaseUrl: config.PUBLIC_BASE_URL,
      contact: {
        email: config.CONTACT_EMAIL,
        instagram: config.CONTACT_INSTAGRAM_URL,
      },
      log: (event) => logger.info(event),
    }
  : null;

/**
 * Read a JSON request body, with a ceiling.
 *
 * Unauthenticated or not, an endpoint that will buffer whatever it is sent is a
 * way to exhaust the process's memory with one request. Nothing here needs more
 * than a few hundred bytes.
 */
const MAX_BODY_BYTES = 64 * 1024;

/**
 * The one body that is legitimately bigger: a client list from a spreadsheet,
 * up to MAX_IMPORT_ROWS rows of an address and a few labels each. Only that
 * route gets it, and only after authentication.
 */
const MAX_IMPORT_BODY_BYTES = 1024 * 1024;

async function readJsonBody(req: IncomingMessage, maxBytes = MAX_BODY_BYTES): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;

  for await (const chunk of req) {
    const buffer = chunk as Buffer;
    size += buffer.length;
    if (size > maxBytes) throw new PayloadTooLargeError();
    chunks.push(buffer);
  }

  if (size === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new MalformedBodyError();
  }
}

class PayloadTooLargeError extends Error {}
class MalformedBodyError extends Error {}

/** Turns a body-reading failure into a response, or null if it is something else. */
function bodyErrorResponse(error: unknown): HttpResponse | null {
  if (error instanceof PayloadTooLargeError) {
    return { status: 413, contentType: 'application/json', body: '{"error":"Gövde çok büyük."}' };
  }
  if (error instanceof MalformedBodyError) {
    return { status: 400, contentType: 'application/json', body: '{"error":"Geçersiz JSON."}' };
  }
  return null;
}

function send(res: ServerResponse, response: HttpResponse): void {
  res.writeHead(response.status, {
    'Content-Type': response.contentType,
    // Nothing here is worth caching, and an unsubscribe page cached by a shared
    // proxy would be shown to the wrong person.
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    // The unsubscribe page is the only HTML we serve and it carries no script,
    // no styles from anywhere else and no frames. Saying so costs one header and
    // closes the injection routes outright rather than relying on escaping alone.
    'Content-Security-Policy':
      "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
    'X-Frame-Options': 'DENY',
    // Two years, with subdomains. The unsubscribe link is printed in email and
    // clicked from clients we do not control; a downgrade there would put a
    // token in the clear.
    'Strict-Transport-Security': 'max-age=63072000; includeSubDomains',
    ...response.headers,
  });
  res.end(response.body);
}

/**
 * The CORS headers this request's origin has earned, or none.
 *
 * Computed once and merged into every response by `route`, rather than added at
 * each door. Fifty routes cannot each remember a header, and the one that forgets
 * is the one a firm's panel calls.
 */
function panelCorsHeaders(req: IncomingMessage): Record<string, string> {
  const origin = req.headers.origin;
  if (!origin) return {};
  // Both allowlists: the panel's, and the operations board's, which may be served
  // from somewhere else entirely (`OPS_ALLOWED_ORIGINS`).
  const permitted =
    permittedOrigin(origin, panelCors.allowedOrigins, panelCors.allowLocalhost) ??
    permittedOrigin(origin, operationsCors.allowedOrigins, operationsCors.allowLocalhost);
  // Vary either way: a cache must not hand one origin's answer to another.
  return permitted
    ? { 'Access-Control-Allow-Origin': permitted, Vary: 'Origin' }
    : { Vary: 'Origin' };
}

/**
 * The preflight, answered for every path before routing.
 *
 * A browser sends this before any cross-origin call carrying `Authorization`, and
 * it carries no credentials of its own - so there is nothing to authenticate and
 * nothing to rate limit, only a question about headers. Answered in one place
 * because fifty routes cannot each remember to.
 */
function preflight(req: IncomingMessage): HttpResponse {
  return {
    status: 204,
    contentType: 'text/plain; charset=utf-8',
    body: '',
    headers: {
      ...panelCorsHeaders(req),
      'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type',
      'Access-Control-Max-Age': '600',
    },
  };
}

async function route(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
  const method = req.method ?? 'GET';

  // The operations view. Before everything authenticated, because it carries no
  // session: one shared operator token, and data that belongs to no tenant.
  if (url.pathname === '/operasyon') {
    const origin = req.headers.origin;
    // The preflight for this path is answered before routing, by `preflight`,
    // which consults this allowlist too.
    if (method === 'GET') {
      const refused = limited(req, RATE_LIMITS.authenticated, 'operasyon');
      if (refused) { send(res, refused); return; }
      send(res, await getOperations(
        {
          db: db.owner,
          token: config.OPS_TOKEN,
          ...operationsCors,
          log: (event) => logger.info(event),
          report: apiReport,
        },
        req.headers.authorization,
        origin,
      ));
      return;
    }
  }

  if (url.pathname === '/saglik') {
    // Watched externally: an alerting system inside the thing it monitors cannot
    // report its own death.
    send(res, { status: 200, contentType: 'application/json', body: '{"ok":true}' });
    return;
  }

  /**
   * The page every request we make points at, in X-Crawler-Info.
   *
   * Public and unauthenticated because the reader is somebody in an
   * institution's IT unit who has just found our traffic in a log. Requiring
   * anything of them would defeat the purpose: this exists so they can check who
   * we are without having to ask us.
   */
  if (url.pathname === '/bot' && (method === 'GET' || method === 'HEAD')) {
    const refused = limited(req, RATE_LIMITS.unsubscribe, 'bot');
    if (refused) { send(res, refused); return; }
    send(res, await botPage({
      db: db.app,
      contactEmail: config.CRAWLER_CONTACT_EMAIL,
      infoUrl: config.CRAWLER_INFO_URL,
      userAgent: CRAWLER_UA,
      minDelayMs: config.CRAWLER_MIN_DELAY_MS,
      maxConcurrencyPerDomain: config.CRAWLER_MAX_CONCURRENCY_PER_DOMAIN,
    }));
    return;
  }

  // The compliance calendar's subscription address. No session - a calendar app
  // cannot send one - so it is matched before the authenticated routes, and the
  // token in the path is the whole credential.
  const calendarFeedMatch = /^\/takvim\/ics\/([^/]+)$/.exec(url.pathname);
  if (calendarFeedMatch?.[1] && (method === 'GET' || method === 'HEAD')) {
    const refused = limited(req, RATE_LIMITS.calendarFeed, 'takvim-ics');
    if (refused) { send(res, refused); return; }
    const feedDeps: CalendarDeps | null = product ?? null;
    if (!feedDeps) {
      send(res, { status: 501, contentType: 'text/plain; charset=utf-8', body: 'Takvim bu kurulumda yapılandırılmamış.' });
      return;
    }
    send(res, await getCalendarIcs(feedDeps, calendarFeedMatch[1]));
    return;
  }

  const unsubscribeMatch = /^\/abonelik\/([^/]+)$/.exec(url.pathname);
  if (unsubscribeMatch?.[1]) {
    const refused = limited(req, RATE_LIMITS.unsubscribe, 'abonelik');
    if (refused) { send(res, refused); return; }
    // A malformed percent-escape throws. It used to reach the catch-all as a
    // 500 and an error log line for every probe of a broken link (2026-09-13
    // security audit); a token we generate never contains one, so it is simply
    // not a token.
    let token: string;
    try {
      token = decodeURIComponent(unsubscribeMatch[1]);
    } catch {
      send(res, { status: 404, contentType: 'text/plain; charset=utf-8', body: 'Bulunamadı' });
      return;
    }
    send(res, await unsubscribe(method, token));
    return;
  }

  /**
   * Signing in, and everything around it.
   *
   * The only authenticated-adjacent surface a stranger can reach, so every one
   * of these is rate limited by address and the refusals are deliberately
   * indistinguishable from each other (auth-routes.ts).
   */
  if (
    url.pathname === '/kayit' ||
    url.pathname === '/giris' ||
    url.pathname === '/oturum/yenile' ||
    url.pathname === '/cikis' ||
    url.pathname === '/sifre' ||
    url.pathname === '/sifre/kurtar' ||
    url.pathname === '/sifre/kod-iste' ||
    url.pathname === '/sifre/kodla-sifirla'
  ) {
    if (!authRoutes) {
      send(res, {
        status: 501,
        contentType: 'application/json; charset=utf-8',
        body: JSON.stringify({ error: 'Kimlik doğrulama yapılandırılmamış.' }),
      });
      return;
    }

    try {
      if (url.pathname === '/kayit' && method === 'POST') {
        // Each one creates a firm. Unbounded, this endpoint is how somebody
        // fills the organizations table as fast as they can make requests.
        const refused = limited(req, RATE_LIMITS.signUp, 'kayit');
        if (refused) { send(res, refused); return; }
        send(res, await postRegister(authRoutes, await readJsonBody(req)));
        return;
      }
      if (url.pathname === '/giris' && method === 'POST') {
        const refused = limited(req, RATE_LIMITS.signIn, 'giris');
        if (refused) { send(res, refused); return; }
        send(res, await postSignIn(authRoutes, await readJsonBody(req)));
        return;
      }
      if (url.pathname === '/oturum/yenile' && method === 'POST') {
        const refused = limited(req, RATE_LIMITS.authenticated, 'yenile');
        if (refused) { send(res, refused); return; }
        send(res, await postRefresh(authRoutes, await readJsonBody(req)));
        return;
      }
      if (url.pathname === '/cikis' && method === 'POST') {
        send(res, await postSignOut(authRoutes, await readJsonBody(req)));
        return;
      }
      if (url.pathname === '/sifre' && method === 'POST') {
        const refused = limited(req, RATE_LIMITS.signIn, 'sifre');
        if (refused) { send(res, refused); return; }
        send(res, await postChangePassword(authRoutes, req.headers.authorization, await readJsonBody(req)));
        return;
      }
      if (url.pathname === '/sifre/kurtar' && method === 'POST') {
        // The tightest of the lot: a recovery code is the one credential that
        // is short enough to be worth guessing at all.
        const refused = limited(req, RATE_LIMITS.recovery, 'kurtar');
        if (refused) { send(res, refused); return; }
        send(res, await postRecoverPassword(authRoutes, await readJsonBody(req)));
        return;
      }
      if (url.pathname === '/sifre/kod-iste' && method === 'POST') {
        const refused = limited(req, RATE_LIMITS.passwordResetRequest, 'sifre-kod-iste');
        if (refused) { send(res, refused); return; }
        send(res, await postRequestPasswordReset(authRoutes, await readJsonBody(req)));
        return;
      }
      if (url.pathname === '/sifre/kodla-sifirla' && method === 'POST') {
        const refused = limited(req, RATE_LIMITS.passwordResetCode, 'sifre-kodla');
        if (refused) { send(res, refused); return; }
        send(res, await postResetPasswordWithCode(authRoutes, await readJsonBody(req)));
        return;
      }
    } catch (error) {
      const response = bodyErrorResponse(error) ?? authErrorResponse(error);
      if (response) { send(res, response); return; }
      throw error;
    }
  }

  /**
   * The legal texts, and the register of who accepted them.
   *
   * `GET /yasal/metinler` is unauthenticated: the consent dialog is shown to
   * somebody who has just registered and accepted nothing, and a notice behind a
   * login is a notice nobody was given.
   */
  if (url.pathname.startsWith('/yasal/')) {
    if (!legalRoutes) {
      send(res, {
        status: 501,
        contentType: 'application/json; charset=utf-8',
        body: JSON.stringify({ error: 'Kimlik doğrulama yapılandırılmamış.' }),
      });
      return;
    }

    try {
      if (url.pathname === '/yasal/metinler' && method === 'GET') {
        const refused = limited(req, RATE_LIMITS.authenticated, 'yasal-metinler');
        if (refused) { send(res, refused); return; }
        send(res, await legalRoutes.getDocuments());
        return;
      }
      const refused = limited(req, RATE_LIMITS.authenticated, 'yasal');
      if (refused) { send(res, refused); return; }

      if (url.pathname === '/yasal/kabul' && method === 'POST') {
        send(res, await legalRoutes.postAccept(req.headers.authorization, await readJsonBody(req)));
        return;
      }
      if (url.pathname === '/yasal/kabuller' && method === 'GET') {
        send(res, await legalRoutes.getRegister(req.headers.authorization));
        return;
      }
    } catch (error) {
      const response = bodyErrorResponse(error) ?? authErrorResponse(error);
      if (response) { send(res, response); return; }
      throw error;
    }
  }

  // The front door. The only endpoints a valid token with no firm behind it may
  // reach: everything below resolves a membership and refuses without one, which
  // is a closed loop for somebody who has just registered. Creating the firm is
  // no longer one of them - `POST /kayit` does it in the same call that creates
  // the person.
  if (url.pathname === '/ben' || url.pathname === '/davet/kabul') {
    if (!product) {
      send(res, {
        status: 501,
        contentType: 'application/json; charset=utf-8',
        body: JSON.stringify({ error: 'Kimlik doğrulama yapılandırılmamış.' }),
      });
      return;
    }

    try {
      const refused = limited(req, RATE_LIMITS.authenticated, 'baslangic');
      if (refused) { send(res, refused); return; }

      if (url.pathname === '/ben' && method === 'GET') {
        send(res, await getMe(product, req.headers.authorization));
        return;
      }
      // Joining an existing firm: a valid token and no membership, which is the
      // same state as signing up and the same reason it lives out here.
      if (url.pathname === '/davet/kabul' && method === 'POST' && members) {
        send(res, await postAcceptInvitation(
          members, req.headers.authorization, await readJsonBody(req),
        ));
        return;
      }
    } catch (error) {
      const response = bodyErrorResponse(error) ?? authErrorResponse(error);
      if (response) { send(res, response); return; }
      throw error;
    }
  }

  if (
    url.pathname.startsWith('/taslaklar') ||
    url.pathname.startsWith('/muvekkiller') ||
    url.pathname.startsWith('/mevzuat/') ||
    url.pathname.startsWith('/uyeler') ||
    url.pathname.startsWith('/takvim') ||
    url.pathname === '/paket' ||
    url.pathname === '/hesap' ||
    url.pathname.startsWith('/ayarlar/')
  ) {
    if (!product) {
      send(res, {
        status: 501,
        contentType: 'application/json; charset=utf-8',
        body: JSON.stringify({ error: 'Kimlik doğrulama yapılandırılmamış.' }),
      });
      return;
    }

    try {
      const refused = limited(req, RATE_LIMITS.authenticated, 'urun');
      if (refused) { send(res, refused); return; }

      const draftPath = /^\/taslaklar(?:\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}))?(?:\/(onayla|reddet|alicilar|ingilizce|almanca))?$/
        .exec(url.pathname);
      if (draftPath) {
        const [, draftId, action] = draftPath;

        if (!draftId && method === 'GET') {
          send(res, await getDraftInbox(product, req.headers.authorization, url.searchParams));
          return;
        }
        if (draftId && !action) {
          if (method === 'GET') {
            send(res, await getDraft(product, req.headers.authorization, draftId));
            return;
          }
          if (method === 'PATCH') {
            send(res, await patchDraft(product, req.headers.authorization, draftId, await readJsonBody(req)));
            return;
          }
        }
        const translation = action ? TRANSLATION_PATHS[action] : undefined;
        if (draftId && translation && method === 'PATCH') {
          send(res, await patchDraftTranslation(product, req.headers.authorization, draftId, translation, await readJsonBody(req)));
          return;
        }
        if (draftId && translation && method === 'POST') {
          send(res, await postDraftTranslation(product, req.headers.authorization, draftId, translation, await readJsonBody(req)));
          return;
        }
        if (draftId && action && method === 'POST') {
          const body = await readJsonBody(req);
          if (action === 'onayla') {
            send(res, await postApproveDraft(product, req.headers.authorization, draftId, body));
            return;
          }
          if (action === 'reddet') {
            send(res, await postDiscardDraft(product, req.headers.authorization, draftId, body));
            return;
          }
          send(res, await postDraftRecipient(product, req.headers.authorization, draftId, body));
          return;
        }
      }

      // When and in which colour the firm's client emails go out.
      // Closing the account. Reachable by a firm whose subscription has
      // lapsed - that is the firm most likely to want it, and an erasure
      // request that depends on paying is not an erasure request (KVKK m.7).
      if (url.pathname === '/hesap' && method === 'DELETE') {
        send(res, await deleteAccount(product, req.headers.authorization, await readJsonBody(req)));
        return;
      }

      // Switching the running trial between Solo and Büro. Refused outside a
      // live trial by app.choose_trial_plan, which is also where the clock is
      // protected from being restarted.
      if (url.pathname === '/paket' && method === 'PATCH') {
        send(res, await patchPlan(product, req.headers.authorization, await readJsonBody(req)));
        return;
      }

      // Connecting the firm's sending mailbox: one SMTP connection, tested
      // before it is stored. The DPA that used to live at
      // /ayarlar/veri-isleme-sozlesmesi is now one of the documents behind
      // POST /yasal/kabul, so that every acceptance lands in one register.
      if (url.pathname === '/ayarlar/posta' && mailbox) {
        if (method === 'GET') {
          send(res, await getMailbox(mailbox, req.headers.authorization));
          return;
        }
        if (method === 'PUT') {
          // Limited, because this opens a connection to a host and port the
          // caller chose. See RATE_LIMITS.mailboxProbe.
          const refused = limited(req, RATE_LIMITS.mailboxProbe, 'posta-kur');
          if (refused) {
            send(res, refused);
            return;
          }
          send(res, await putMailbox(mailbox, req.headers.authorization, await readJsonBody(req)));
          return;
        }
        if (method === 'DELETE') {
          send(res, await deleteMailbox(mailbox, req.headers.authorization));
          return;
        }
      }
      if (url.pathname === '/ayarlar/posta/saglayici' && method === 'POST' && mailbox) {
        const refused = limited(req, RATE_LIMITS.mailboxDetect, 'posta-saglayici');
        if (refused) {
          send(res, refused);
          return;
        }
        send(res, await postMailboxDetect(mailbox, req.headers.authorization, await readJsonBody(req)));
        return;
      }
      if (url.pathname === '/ayarlar/posta/dene' && method === 'POST' && mailbox) {
        const refused = limited(req, RATE_LIMITS.mailboxProbe, 'posta-dene');
        if (refused) {
          send(res, refused);
          return;
        }
        send(res, await postMailboxTest(mailbox, req.headers.authorization, await readJsonBody(req)));
        return;
      }
      if (url.pathname.startsWith('/ayarlar/posta') && !mailbox) {
        send(res, {
          status: 501,
          contentType: 'application/json; charset=utf-8',
          body: JSON.stringify({ error: 'Posta kutusu bağlama bu kurulumda yapılandırılmamış.' }),
        });
        return;
      }

      if (url.pathname === '/ayarlar/gonderim') {
        if (method === 'GET') {
          send(res, await getDeliverySettingsRoute(product, req.headers.authorization));
          return;
        }
        if (method === 'PATCH') {
          send(res, await patchDeliverySettingsRoute(product, req.headers.authorization, await readJsonBody(req)));
          return;
        }
      }

      // What the inbox learned from the firm's discards, and the rules it accepted.
      if (url.pathname === '/ayarlar/oncelik') {
        if (method === 'GET') {
          send(res, await getRelevance(product, req.headers.authorization));
          return;
        }
        if (method === 'POST') {
          send(res, await postRelevanceDecision(product, req.headers.authorization, await readJsonBody(req)));
          return;
        }
      }
      const rulePath = /^\/ayarlar\/oncelik\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/.exec(url.pathname);
      if (rulePath?.[1] && method === 'PATCH') {
        send(res, await patchRelevanceRule(product, req.headers.authorization, rulePath[1], await readJsonBody(req)));
        return;
      }

      if (url.pathname === '/ayarlar/alan-adi' && domainSettings) {
        if (method === 'GET') {
          send(res, await getDomainSettings(domainSettings, req.headers.authorization));
          return;
        }
        if (method === 'PUT') {
          send(res, await putDomainSettings(domainSettings, req.headers.authorization, await readJsonBody(req)));
          return;
        }
      }
      if (url.pathname === '/ayarlar/alan-adi/dogrula' && method === 'POST' && domainSettings) {
        send(res, await verifyDomain(domainSettings, req.headers.authorization));
        return;
      }

      // The address every notification email prints. It has to answer.
      if (url.pathname === '/ayarlar/bildirimler') {
        if (method === 'GET') {
          send(res, await getNotificationSettings(product, req.headers.authorization));
          return;
        }
        if (method === 'PATCH') {
          send(res, await patchNotificationSettings(
            product, req.headers.authorization, await readJsonBody(req),
          ));
          return;
        }
      }

      // Which consolidated instruments changed. Global content, so no tenant
      // scoping - but behind the same authentication as the rest of the panel.
      // The laws the firm follows.
      if (url.pathname === '/mevzuat/takip') {
        if (method === 'GET') {
          send(res, await getWatchList(product, req.headers.authorization));
          return;
        }
        if (method === 'POST') {
          send(res, await postWatchedLaw(product, req.headers.authorization, await readJsonBody(req)));
          return;
        }
      }
      const watchPath = /^\/mevzuat\/takip\/(\d{1,5})$/.exec(url.pathname);
      if (watchPath?.[1] && method === 'DELETE') {
        send(res, await deleteWatchedLaw(product, req.headers.authorization, watchPath[1]));
        return;
      }

      if (url.pathname === '/mevzuat/guncellenenler' && method === 'GET') {
        send(res, await getLegislationUpdates(product, req.headers.authorization, url.searchParams));
        return;
      }

      if (members) {
        if (url.pathname === '/uyeler' && method === 'GET') {
          send(res, await getMembers(members, req.headers.authorization));
          return;
        }
        // Partner is priced by conversation, so this is the tier's mechanism
        // rather than a form. Matched before the :id routes, since "partner-talep"
        // is not a uuid but the reader should not have to work that out.
        if (url.pathname === '/uyeler/partner-talep') {
          if (method === 'POST') {
            send(res, await postPartnerInquiry(
              members, req.headers.authorization, await readJsonBody(req),
            ));
            return;
          }
          if (method === 'GET') {
            send(res, await getPartnerInquiries(members, req.headers.authorization));
            return;
          }
        }
        if (url.pathname === '/uyeler/davet' && method === 'POST') {
          send(res, await postInvite(members, req.headers.authorization, await readJsonBody(req)));
          return;
        }
        const invitePath = /^\/uyeler\/davet\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/.exec(url.pathname);
        if (invitePath?.[1] && method === 'DELETE') {
          send(res, await deleteInvitation(members, req.headers.authorization, invitePath[1]));
          return;
        }
        // The owner hands a colleague a new password. Before the :id routes,
        // because it is a longer path under the same prefix.
        const resetPath = /^\/uyeler\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/sifre$/.exec(url.pathname);
        if (resetPath?.[1] && method === 'POST') {
          send(res, await postMemberPasswordReset(members, req.headers.authorization, resetPath[1]));
          return;
        }

        const memberPath = /^\/uyeler\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/.exec(url.pathname);
        if (memberPath?.[1]) {
          if (method === 'DELETE') {
            send(res, await deleteMember(members, req.headers.authorization, memberPath[1]));
            return;
          }
          if (method === 'PATCH') {
            send(res, await patchMemberRole(
              members, req.headers.authorization, memberPath[1], await readJsonBody(req),
            ));
            return;
          }
        }
      }

      if (url.pathname === '/takvim' && method === 'GET') {
        send(res, await getCalendar(product, req.headers.authorization, url.searchParams));
        return;
      }
      if (url.pathname === '/takvim/abonelik') {
        if (method === 'POST') {
          send(res, await postCalendarFeed(product, req.headers.authorization));
          return;
        }
        if (method === 'DELETE') {
          send(res, await deleteCalendarFeed(product, req.headers.authorization));
          return;
        }
      }

      // Before the :id route, though "toplu" is no uuid: the reader should not
      // have to work that out.
      if (url.pathname === '/muvekkiller/toplu' && method === 'POST') {
        // The body is read by the handler after it has authenticated the
        // caller, so the larger ceiling is never buffered for a stranger.
        send(res, await postClientImport(
          product, req.headers.authorization, () => readJsonBody(req, MAX_IMPORT_BODY_BYTES),
        ));
        return;
      }

      const clientPath = /^\/muvekkiller(?:\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}))?$/.exec(url.pathname);
      if (clientPath) {
        const clientId = clientPath[1];

        if (!clientId && method === 'GET') {
          send(res, await getClients(product, req.headers.authorization, url.searchParams));
          return;
        }
        if (!clientId && method === 'POST') {
          send(res, await postClient(product, req.headers.authorization, await readJsonBody(req)));
          return;
        }
        if (clientId && method === 'PATCH') {
          send(res, await patchClient(product, req.headers.authorization, clientId, await readJsonBody(req)));
          return;
        }
        if (clientId && method === 'DELETE') {
          send(res, await deleteClient(product, req.headers.authorization, clientId));
          return;
        }
      }
    } catch (error) {
      const response = bodyErrorResponse(error) ?? authErrorResponse(error);
      if (response) { send(res, response); return; }
      throw error;
    }
  }

  if (url.pathname.startsWith('/kvkk/')) {
    if (!dsr) {
      send(res, {
        status: 501,
        contentType: 'application/json; charset=utf-8',
        body: JSON.stringify({ error: 'Kimlik doğrulama yapılandırılmamış.' }),
      });
      return;
    }

    try {
      const refused = limited(req, RATE_LIMITS.authenticated, 'kvkk');
      if (refused) { send(res, refused); return; }

      if (url.pathname === '/kvkk/basvuru' && method === 'POST') {
        send(res, await createDsrRequest(dsr, req.headers.authorization, await readJsonBody(req)));
        return;
      }

      const subject = /^\/kvkk\/ilgili-kisi\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(\/sil)?$/.exec(url.pathname);
      if (subject?.[1]) {
        if (!subject[2] && method === 'GET') {
          // The most expensive query in the system and the most sensitive
          // response, so tighter than ordinary authenticated traffic.
          const tooMany = limited(req, RATE_LIMITS.dsrExport, 'kvkk-export');
          if (tooMany) { send(res, tooMany); return; }
          send(res, await exportSubject(dsr, req.headers.authorization, subject[1]));
          return;
        }
        if (subject[2] && method === 'POST') {
          send(res, await eraseSubject(dsr, req.headers.authorization, subject[1], await readJsonBody(req)));
          return;
        }
      }
    } catch (error) {
      const bodyError = bodyErrorResponse(error);
      if (bodyError) { send(res, bodyError); return; }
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
  // Set before routing, so every response carries it and no route can forget.
  // `writeHead` in `send` merges with what is already set here rather than
  // replacing it, because the names do not collide.
  for (const [name, value] of Object.entries(panelCorsHeaders(req))) {
    res.setHeader(name, value);
  }

  if ((req.method ?? 'GET') === 'OPTIONS') {
    send(res, preflight(req));
    return;
  }

  route(req, res).catch((error: unknown) => {
    logger.error({ err: loggableError(error), path: loggablePath(req.url) }, 'request failed');
    // Never the underlying message: it can name a table or a token.
    send(res, { status: 500, contentType: 'text/plain; charset=utf-8', body: 'Beklenmeyen hata' });
  });
});

/**
 * Refuse to serve on a connection that ignores row-level security.
 *
 * client.ts has always said a production boot check enforces this, and until now
 * there was none: DATABASE_URL_APP was unset, createDatabase fell back to the
 * owner URL, the owner role carries BYPASSRLS, and every policy in the schema
 * was inert. One firm exporting another firm's client succeeded in testing
 * because of it.
 *
 * Fatal in production and loud in development, where a developer without a
 * second role configured should still be able to work - but should know that
 * what they are testing is not what will run.
 */
/**
 * Bounds on how long one connection may hold a slot.
 *
 * Node's defaults are generous enough that a handful of connections opened and
 * left half-written will occupy the server indefinitely - the classic slow
 * loris. None of these endpoints has any reason to take seconds.
 */
server.headersTimeout = 10_000;
server.requestTimeout = 20_000;
server.keepAliveTimeout = 5_000;
// A ceiling on concurrent sockets, so a flood is refused at the door rather than
// consuming a file descriptor each until the process runs out.
server.maxConnections = 512;

async function start(): Promise<void> {
  try {
    await assertRlsIsEnforced(db.app);
    logger.info('row-level security is enforced on the request connection');
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (config.NODE_ENV === 'production') {
      logger.fatal({ err: message }, 'refusing to start');
      await db.close();
      process.exit(1);
    }
    logger.warn({ err: message }, 'tenant isolation is NOT enforced by the database in this process');
  }

  server.listen(config.API_PORT, config.API_HOST, () => {
    logger.info({ port: config.API_PORT, host: config.API_HOST }, 'api started');
  });
}

void start();

async function shutdown(signal: string): Promise<void> {
  logger.info({ signal }, 'shutting down');
  noteCourier?.stop();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await db.close();
  process.exit(0);
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
