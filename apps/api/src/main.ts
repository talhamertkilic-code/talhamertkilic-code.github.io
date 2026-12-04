import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import {
  RATE_LIMITS,
  clientAddress,
  SENSITIVE_KEYS,
  loggableError,
  createRateLimiter,
  createSupabaseAuthProvider,
  decodeEncryptionKey,
  loadConfig,
  supabaseJwksUrl,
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
import {
  authErrorResponse,
  completeGoogleFlow,
  completeMicrosoftFlow,
  disconnectMailbox,
  startGoogleFlow,
  startMicrosoftFlow,
  type MicrosoftOAuthDeps,
  type OAuthDeps,
} from './oauth-routes.js';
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
import { getMe, postSignUp, type OnboardingDeps } from './onboarding-routes.js';
import { patchPlan } from './plan-routes.js';
import { deleteAccount, postAcceptDpa } from './account-routes.js';
import { getOperations, operationsPreflight } from './operations-routes.js';
import {
  deleteInvitation,
  deleteMember,
  getMembers,
  getPartnerInquiries,
  patchMemberRole,
  postAcceptInvitation,
  postInvite,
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
 * The mailbox routes are the exception: they authenticate. Starting a flow needs
 * the firm owner's bearer token, and the callback - which arrives from Google
 * with no session at all - is bound to a firm only by a single-use state. See
 * oauth-routes.ts for why that state is treated as a credential.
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
 * The project reference is enough and is preferred: Supabase publishes an ES256
 * public key, so nothing secret is held for verification, there is no
 * verification key that can leak, and a rotation needs no redeploy. The shared
 * HS256 secret is the fallback for a project that has not moved to asymmetric
 * keys - a value that both signs and verifies is one leak away from anybody
 * minting a token for any user of any firm.
 */
const auth = config.SUPABASE_PROJECT_REF
  ? createSupabaseAuthProvider({ jwksUrl: supabaseJwksUrl(config.SUPABASE_PROJECT_REF) })
  : config.SUPABASE_JWT_SECRET
    ? createSupabaseAuthProvider({ jwtSecret: config.SUPABASE_JWT_SECRET })
    : null;

/**
 * Where Google sends the browser back after a mailbox is connected.
 *
 * One constant for the address we give Google and the route that answers it,
 * because they drifted apart once: the code sent `/oauth/google/callback`
 * while the Google console, the setup guide and the go-live checklist all said
 * `/auth/google/callback`. Measured 2026-09-13 against Google itself - the
 * address the code sent was refused with `redirect_uri_mismatch` before any
 * sign-in page, so no firm could have connected a mailbox. The console entry is
 * the one that is hard to change (it is shared with production), so the code
 * follows it.
 */
const GOOGLE_CALLBACK_PATH = '/auth/google/callback';

/**
 * Microsoft's redirect URI, registered in the Azure app registration under
 * "Web" (docs/microsoft-365-kurulumu.md). Same shape as Google's so the site's
 * rewrite list stays one pattern.
 */
const MICROSOFT_CALLBACK_PATH = '/auth/microsoft/callback';

/**
 * Sending configuration, resolved once at boot.
 *
 * Null when a deployment has not been given the Google client or the encryption
 * key - which is a valid way to run this: the whole Solo package needs neither.
 * The routes then answer 501 rather than half-working.
 */
const oauth: OAuthDeps | null =
  config.GOOGLE_OAUTH_CLIENT_ID && config.GOOGLE_OAUTH_CLIENT_SECRET &&
  config.TOKEN_ENCRYPTION_KEY && auth
    ? {
        // The RLS-bound connection: these routes act for a signed-in user, so
        // every query they make must be decided by row-level security rather
        // than by this code being careful.
        db: db.app,
        auth,
        clientId: config.GOOGLE_OAUTH_CLIENT_ID,
        clientSecret: config.GOOGLE_OAUTH_CLIENT_SECRET,
        // Must match the Google console entry character for character.
        redirectUri: `${config.PUBLIC_BASE_URL.replace(/\/+$/, '')}${GOOGLE_CALLBACK_PATH}`,
        appUrl: config.PUBLIC_BASE_URL,
        encryptionKey: decodeEncryptionKey(config.TOKEN_ENCRYPTION_KEY),
        log: (event) => logger.info(event),
      }
    : null;

if (!oauth) {
  logger.warn(
    'Gmail connection is disabled: GOOGLE_OAUTH_CLIENT_ID, GOOGLE_OAUTH_CLIENT_SECRET, ' +
      'TOKEN_ENCRYPTION_KEY and a Supabase project ref are all required',
  );
}

/** Outlook and Microsoft 365. Independent of Google's: a deployment may offer either, or both. */
const microsoftOauth: MicrosoftOAuthDeps | null =
  config.MICROSOFT_OAUTH_CLIENT_ID && config.MICROSOFT_OAUTH_CLIENT_SECRET &&
  config.TOKEN_ENCRYPTION_KEY && auth
    ? {
        db: db.app,
        auth,
        tenant: config.MICROSOFT_OAUTH_TENANT_ID,
        clientId: config.MICROSOFT_OAUTH_CLIENT_ID,
        clientSecret: config.MICROSOFT_OAUTH_CLIENT_SECRET,
        redirectUri: `${config.PUBLIC_BASE_URL.replace(/\/+$/, '')}${MICROSOFT_CALLBACK_PATH}`,
        appUrl: config.PUBLIC_BASE_URL,
        encryptionKey: decodeEncryptionKey(config.TOKEN_ENCRYPTION_KEY),
        log: (event) => logger.info(event),
      }
    : null;

if (!microsoftOauth) {
  logger.warn(
    'Outlook / Microsoft 365 connection is disabled: MICROSOFT_OAUTH_CLIENT_ID, ' +
      'MICROSOFT_OAUTH_CLIENT_SECRET and TOKEN_ENCRYPTION_KEY are required',
  );
}

/**
 * KVKK tooling for the firm to answer its own clients.
 *
 * Available whenever authentication is configured, independently of whether
 * sending is: a firm on the Solo package holds no client list and has nothing to
 * export, but a firm that has downgraded still has to be able to answer requests
 * about the clients it used to have.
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
 * values. Whether Microsoft sending is switched on, whether Google sign-in is
 * configured, whether rate limits trust a proxy - the questions an operator
 * asks first when something about sign-in or sending looks wrong.
 */
const apiStartedAt = new Date().toISOString();
function apiReport(): Record<string, unknown> {
  return {
    startedAt: apiStartedAt,
    nodeEnv: config.NODE_ENV,
    googleOAuth: oauth !== null,
    microsoftOAuth: microsoftOauth !== null,
    trustProxy: config.TRUST_PROXY,
    separateAppRole: config.DATABASE_URL_APP !== undefined,
  };
}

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

async function route(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
  const method = req.method ?? 'GET';

  // The operations view. Before everything authenticated, because it carries no
  // session: one shared operator token, and data that belongs to no tenant.
  if (url.pathname === '/operasyon') {
    const origin = req.headers.origin;
    if (method === 'OPTIONS') { send(res, operationsPreflight(operationsCors, origin)); return; }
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

  if (url.pathname.startsWith('/oauth/microsoft') || url.pathname === MICROSOFT_CALLBACK_PATH) {
    if (!microsoftOauth) {
      send(res, {
        status: 501,
        contentType: 'application/json; charset=utf-8',
        body: JSON.stringify({ error: 'Outlook / Microsoft 365 bağlantısı bu kurulumda yapılandırılmamış.' }),
      });
      return;
    }

    try {
      if (url.pathname === '/oauth/microsoft/start' && method === 'POST') {
        const refused = limited(req, RATE_LIMITS.oauthStart, 'oauth-start');
        if (refused) { send(res, refused); return; }
        send(res, await startMicrosoftFlow(microsoftOauth, req.headers.authorization));
        return;
      }
      if (url.pathname === MICROSOFT_CALLBACK_PATH && method === 'GET') {
        const refused = limited(req, RATE_LIMITS.oauthCallback, 'oauth-callback');
        if (refused) { send(res, refused); return; }
        send(
          res,
          await completeMicrosoftFlow(microsoftOauth, {
            code: url.searchParams.get('code') ?? undefined,
            state: url.searchParams.get('state') ?? undefined,
            error: url.searchParams.get('error') ?? undefined,
          }),
        );
        return;
      }
      // Disconnecting is provider-neutral - one live account per firm - so it
      // shares Google's route; this path exists so a Microsoft-only deployment
      // has one too.
      if (url.pathname === '/oauth/microsoft/disconnect' && method === 'POST') {
        const refused = limited(req, RATE_LIMITS.oauthStart, 'oauth-disconnect');
        if (refused) { send(res, refused); return; }
        send(res, await disconnectMailbox(microsoftOauth, req.headers.authorization));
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

  if (url.pathname.startsWith('/oauth/google') || url.pathname === GOOGLE_CALLBACK_PATH) {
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
        // Each start writes an oauth_states row, so an unbounded caller could
        // grow that table as fast as it can make requests.
        const refused = limited(req, RATE_LIMITS.oauthStart, 'oauth-start');
        if (refused) { send(res, refused); return; }
        send(res, await startGoogleFlow(oauth, req.headers.authorization));
        return;
      }
      // GET, because Google redirects a browser here. It is the one endpoint
      // that acts on a GET, and the single-use state is what makes that safe:
      // a link scanner following it burns a state rather than connecting anything.
      if (url.pathname === GOOGLE_CALLBACK_PATH && method === 'GET') {
        const refused = limited(req, RATE_LIMITS.oauthCallback, 'oauth-callback');
        if (refused) { send(res, refused); return; }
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
        // The one mailbox route that had no limit (2026-09-13 security review).
        const refused = limited(req, RATE_LIMITS.oauthStart, 'oauth-disconnect');
        if (refused) { send(res, refused); return; }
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

  // The front door. The only endpoints a valid token with no firm behind it may
  // reach: everything below resolves a membership and refuses without one, which
  // is a closed loop for somebody who has just created an account.
  if (url.pathname === '/baslangic' || url.pathname === '/ben' || url.pathname === '/davet/kabul') {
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
      if (url.pathname === '/baslangic' && method === 'POST') {
        send(res, await postSignUp(product, req.headers.authorization, await readJsonBody(req)));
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

      // The owner accepts the data processing agreement. Without it the database
      // refuses every client (KVKK m.12/2), so this is what switches the Büro
      // package's client email on.
      if (url.pathname === '/ayarlar/veri-isleme-sozlesmesi' && method === 'POST') {
        send(res, await postAcceptDpa(product, req.headers.authorization, await readJsonBody(req)));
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
