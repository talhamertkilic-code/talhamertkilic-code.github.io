import { z } from 'zod';
import { ConfigError } from './errors.js';

/**
 * In a .env file, an empty value means "not set" - not "set to the empty
 * string". zod's `.optional()` accepts only `undefined`, so a variable left
 * blank in the template would otherwise fail validation and refuse to boot over
 * a value nothing needs yet.
 */
function emptyAsUndefined(value: unknown): unknown {
  return typeof value === 'string' && value.trim() === '' ? undefined : value;
}

/**
 * Every environment variable the system reads, validated once at boot.
 * Nothing downstream touches `process.env` directly.
 */
const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  LOG_LEVEL: z.enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal']).default('info'),

  API_PORT: z.coerce.number().int().positive().default(3000),
  API_HOST: z.string().default('0.0.0.0'),
  PUBLIC_BASE_URL: z.url(),

  /**
   * Believe X-Forwarded-For when deciding who is being rate limited.
   *
   * Only true behind a real proxy: a header anyone can set is a rate-limit key
   * anyone can rotate, so trusting it without a proxy in front is the same as
   * having no limiter while appearing to have one.
   *
   * It was read straight off process.env until now, which put a security
   * decision outside the one place this project validates the outside world.
   * `.strict()` here means a typo fails at boot instead of quietly resolving to
   * the wrong side of that decision.
   */
  TRUST_PROXY: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),

  DATABASE_URL: z.string().min(1),
  DATABASE_URL_APP: z.preprocess(emptyAsUndefined, z.string().min(1).optional()),

  /**
   * The Supabase project reference, e.g. `abcdefghijklmnop`.
   *
   * That is all authentication needs: the public key set is derived from it and
   * fetched over TLS, so nothing secret is held for verification. Measured on
   * this project - the JWKS endpoint serves an ES256 key.
   */
  SUPABASE_PROJECT_REF: z.preprocess(
    emptyAsUndefined,
    z.string().regex(/^[a-z]{16,32}$/, 'looks like a Supabase project ref').optional(),
  ),

  /**
   * The legacy HS256 signing secret, for a project that has not moved to
   * asymmetric keys.
   *
   * Prefer SUPABASE_PROJECT_REF. A value that both signs and verifies is one
   * leak away from anybody minting a token for any user of any firm, whereas a
   * published public key cannot be used to forge anything.
   */
  SUPABASE_JWT_SECRET: z.preprocess(emptyAsUndefined, z.string().min(1).optional()),

  // The queue is pgmq inside the same Postgres, so there is no separate broker
  // URL: enqueueing is transactional with the write that caused it, and there is
  // no second copy of personal data to secure, declare and expire.
  WORKER_ID: z.string().min(1).default('local-dev'),
  QUEUE_POLL_INTERVAL_MS: z.coerce.number().int().min(250).default(2000),
  QUEUE_VISIBILITY_TIMEOUT_S: z.coerce.number().int().min(30).default(120),

  ANTHROPIC_API_KEY: z.string().min(1),
  /**
   * Summarising is O(documents) and runs while nobody is watching.
   *
   * Opus was the default, and that is the wrong default for a job that fires
   * unattended thousands of times a month: one pass over a single SPK bulletin
   * cost $0.87 on 2026-09-18, and an evening of catching up on a backlog cost
   * $20. The summaries are short and structured, and every quotation in one is
   * checked against the source text by the citation verifier whichever model
   * wrote it - so the expensive model is worth being an explicit choice rather
   * than what you get by forgetting to make one.
   */
  ANTHROPIC_MODEL_SUMMARY: z.string().default('claude-sonnet-5'),
  // Classification runs on OpenAI (GPT-5.6 Luna): built for high-volume
  // classification, about a fifth the price of the nearest Claude tier, and it
  // keeps this step alive if Anthropic has an outage. Only public legislation
  // text reaches it - never personal data.
  OPENAI_API_KEY: z.string().min(1),
  OPENAI_MODEL_CLASSIFY: z.string().default('gpt-5.6-luna'),

  /**
   * The address institutions reach us at, sent on every crawler request.
   *
   * It has to be an address that actually receives mail. The whole reason the
   * identity travels in `From` and `X-Crawler-Info` rather than in a bot name -
   * measured: a bot name in the User-Agent gets dropped by the Gazette's WAF -
   * is so an institution that wants us to stop has somebody to tell. A `From`
   * pointing at a domain we have not registered yet bounces, which is worse than
   * no header at all: it looks like an address and answers nobody.
   */
  CRAWLER_CONTACT_EMAIL: z.email(),
  CRAWLER_INFO_URL: z.url(),
  /**
   * Where a firm asking about Partner reaches a person.
   *
   * Partner is priced by conversation (`plans.pricing_mode = 'contact'`), so
   * these are not decoration - they are the mechanism of the top tier. Two
   * channels because a firm that has not signed anything yet will use whichever
   * it already has open, and a single address that goes unwatched for a day is
   * how a commercial conversation dies before it starts.
   */
  CONTACT_EMAIL: z.email(),
  /** Optional: absent simply means the panel offers one channel instead of two. */
  CONTACT_INSTAGRAM_URL: z.url().optional(),
  /**
   * Stop doing anything that costs money.
   *
   * Every lira this system spends before it has a customer is spent on the two
   * model calls a pass makes - the classifier on each item, the summariser on
   * the ones that concern somebody - and on the translator. Measured over four
   * days of running it like a live system: $3.71, most of it summarising the
   * same gazette a paying firm would have wanted anyway. That is cheap to run
   * and pointless to pay for while nobody is reading the output.
   *
   * Set, the worker still boots, still drains its queues, still runs retention
   * and the watchdog - all of which are free - and refuses the two jobs that
   * are not. Nothing is marked failed and no retry budget is spent: a pass that
   * never ran leaves the index untouched, so the day it is turned off again,
   * everything unread is still unread and gets read.
   *
   * Default false, because the live system must crawl. If this is ever true in
   * production the sources go quiet and the silence detector says so - it counts
   * the days we *looked*, so a deliberate pause is not mistaken for an
   * institution that stopped publishing.
   */
  PAID_WORK_PAUSED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),

  CRAWLER_MIN_DELAY_MS: z.coerce.number().int().min(1000).default(5000),
  CRAWLER_MAX_CONCURRENCY_PER_DOMAIN: z.coerce.number().int().min(1).max(1).default(1),

  /**
   * The OAuth client a firm connects its sending mailbox through. Optional so a
   * deployment that only reads summaries - the whole Solo package - boots
   * without them; the deliver handler refuses to send if they are missing.
   */
  GOOGLE_OAUTH_CLIENT_ID: z.preprocess(emptyAsUndefined, z.string().min(1).optional()),
  GOOGLE_OAUTH_CLIENT_SECRET: z.preprocess(emptyAsUndefined, z.string().min(1).optional()),

  /**
   * The Microsoft app registration a firm on Outlook or Microsoft 365 connects
   * through - `Mail.Send` only (docs/microsoft-365-kurulumu.md). Optional for
   * the same reason as Google's; a deployment with neither offers no mailbox.
   *
   * The tenant is `common` so a firm's Microsoft 365 account and a lawyer's
   * personal Outlook.com address can both connect; a single-firm deployment
   * can pin it to the firm's own tenant id.
   */
  MICROSOFT_OAUTH_CLIENT_ID: z.preprocess(emptyAsUndefined, z.string().min(1).optional()),
  MICROSOFT_OAUTH_CLIENT_SECRET: z.preprocess(emptyAsUndefined, z.string().min(1).optional()),
  MICROSOFT_OAUTH_TENANT_ID: z.preprocess(
    emptyAsUndefined,
    z
      .string()
      .regex(
        /^(common|organizations|consumers|[0-9a-f-]{36}|[a-z0-9.-]+\.[a-z]{2,})$/i,
        'MICROSOFT_OAUTH_TENANT_ID must be common, organizations, consumers, a tenant id or a verified domain',
      )
      .default('common'),
  ),

  /**
   * Our own outbound mail, for notifying lawyers. Distinct from the firm's
   * connected Gmail, which sends *client* email from the firm's own mailbox.
   *
   * SMTP rather than a provider's HTTP API: personal data must be able to move
   * to Turkey (portability), and SMTP is the one interface every provider
   * speaks, including a Turkish one. Optional - a deployment doing crawl and
   * summarisation only needs none of it.
   */
  SMTP_URL: z.preprocess(emptyAsUndefined, z.string().min(1).optional()),
  NOTIFY_FROM_ADDRESS: z.preprocess(emptyAsUndefined, z.email().optional()),
  NOTIFY_FROM_NAME: z.string().default('Mevzudar'),

  /**
   * The operator alert channel.
   *
   * Optional so a development box runs without it, and a serious thing to leave
   * empty in production: `app.raise_alert` keeps writing rows and nobody hears
   * them. Telegram rather than email on purpose - when the thing that broke is
   * the database or our own mail, an alert path that needs either never leaves
   * the building.
   */
  TELEGRAM_BOT_TOKEN: z.preprocess(emptyAsUndefined, z.string().min(1).optional()),
  /** Comma-separated chat ids: one per operator, so alerts reach every phone. */
  TELEGRAM_CHAT_IDS: z.preprocess(emptyAsUndefined, z.string().min(1).optional()),

  /**
   * The dead man's switch: an external monitor that alarms when we stop pinging.
   *
   * The only alarm that cannot come from inside. Every other alert in this
   * system is raised by code running in it, so none of them can report the
   * system's own death - and this variable sat in the template for days with no
   * code reading it, which meant the whole worker could stop and the only signal
   * would have been an absence nobody was watching for.
   */
  HEALTHCHECK_PING_URL: z.preprocess(emptyAsUndefined, z.url().optional()),

  /**
   * The operations view's one credential.
   *
   * Not a user session: the data behind it belongs to no tenant, and the
   * people who read it are not users of the product. Unset means the
   * endpoint refuses everybody, which is the right default for a thing
   * whose whole protection is one shared string.
   */
  OPS_TOKEN: z.string().min(24, 'OPS_TOKEN en az 24 karakter olmalı.').optional(),

  /**
   * Other origins whose pages may read `/operasyon`, comma-separated - the
   * operations panel on Vercel, say. The site's own origin (PUBLIC_BASE_URL)
   * is always allowed and needs no entry here. Until 2026-09-19 the endpoint
   * echoed whatever origin asked; harmless without the token, and still the
   * first thing a penetration test lists.
   */
  OPS_ALLOWED_ORIGINS: z.preprocess(emptyAsUndefined, z.string().min(1).optional()),

  TOKEN_ENCRYPTION_KEY: z.preprocess(
    emptyAsUndefined,
    z
      .string()
      .refine((v) => Buffer.from(v, 'base64').length === 32, 'must be 32 bytes, base64-encoded')
      .optional(),
  ),
});

export type Config = z.infer<typeof envSchema>;

/**
 * Every variable this schema knows about.
 *
 * Exported so a test can hold `.env.example` against it. The template is the
 * only instruction a fresh deployment gets, and a variable missing from it is
 * not a compile error or a crash - it is an API that starts, answers health
 * checks, and refuses every request. SUPABASE_PROJECT_REF sat outside the
 * template for two days in exactly that state.
 */
export const CONFIG_KEYS: readonly string[] = Object.keys(envSchema.shape);

let cached: Config | undefined;

/**
 * Parse and cache configuration. Throws a readable ConfigError listing every
 * problem at once, so a misconfigured deploy fails at boot rather than at the
 * first request that happens to need the missing value.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  if (cached) return cached;
  const result = envSchema.safeParse(env);
  if (!result.success) {
    const details = result.error.issues
      .map((i) => `  ${i.path.join('.') || '(root)'}: ${i.message}`)
      .join('\n');
    throw new ConfigError(`Invalid environment configuration:\n${details}`);
  }
  cached = result.data;
  return cached;
}

/** Test helper: forget the cached config so the next load re-reads the env. */
export function resetConfigCache(): void {
  cached = undefined;
}

/**
 * The crawler's identity headers.
 *
 * Deliberately NOT the User-Agent. Measured on 2026-09-07: appending a bot name
 * to the UA makes resmigazete.gov.tr's WAF drop the request (timeout), while the
 * same request with a plain Chrome UA plus these headers returns 200. We are a
 * real Chromium, so the UA is not a lie; the identity travels here instead.
 * See CLAUDE.md red line #4.
 */
export function crawlerIdentityHeaders(config: Config): Record<string, string> {
  return {
    From: config.CRAWLER_CONTACT_EMAIL,
    'X-Crawler-Info': config.CRAWLER_INFO_URL,
  };
}
