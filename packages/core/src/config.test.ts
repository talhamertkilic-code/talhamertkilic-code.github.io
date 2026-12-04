import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CONFIG_KEYS } from './config.js';

/**
 * `.env.example` against the schema that actually reads the environment.
 *
 * The template is the only instruction a fresh deployment gets, and drift
 * between the two is invisible in the way this project cares about most: a
 * missing variable is not a compile error and not a crash. It is an API that
 * boots, passes its health check, and refuses every request.
 *
 * That happened. SUPABASE_PROJECT_REF - then the only working authentication path,
 * and the one the go-live checklist calls a gate - existed in the schema and in
 * one developer's .env, and was absent from the template. Anyone deploying from
 * the repo would have filled in the deprecated HS256 secret instead, or nothing,
 * and met a product where every endpoint answered 501.
 */

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

const templateKeys = new Set(
  readFileSync(join(repoRoot, '.env.example'), 'utf8')
    .split(/\r?\n/)
    .filter((line) => /^[A-Z][A-Z0-9_]*=/.test(line))
    .map((line) => line.slice(0, line.indexOf('='))),
);

/**
 * Variables the template offers that no code reads yet, each with the reason.
 *
 * Same shape as the ACCEPTED list in `npm run db:audit`, and for the same
 * reason: a check that reports twenty known things every run is a check nobody
 * reads. Anything not named here is a new gap and fails the test.
 *
 * Removing an entry is how a feature gets finished. Adding one is a decision,
 * and it belongs in a commit message.
 */
const PLANNED: Record<string, string> = {
  // CLAUDE.md ranks IMAP first among channels - "IMAP e-bülten > yapısal
  // endpoint > Playwright" - and it is the one channel with no code at all. Two
  // sources work today and neither needs it.
  INTAKE_IMAP_HOST: 'IMAP intake channel is designed but unbuilt',
  INTAKE_IMAP_PORT: 'IMAP intake channel is designed but unbuilt',
  INTAKE_IMAP_USER: 'IMAP intake channel is designed but unbuilt',
  INTAKE_IMAP_PASSWORD: 'IMAP intake channel is designed but unbuilt',

  // Firms send through their own mailbox by design, which is what makes the
  // sender identity honest. A shared ESP is a different product decision.
  ESP_API_KEY: 'no ESP: firms send through their own mailbox',
  ESP_DEFAULT_FROM_DOMAIN: 'no ESP: firms send through their own mailbox',

  // Deliberate, and recorded in the go-live checklist: pricing is undecided and
  // the product must be seen working live before money moves.
  // Provider-neutral names on purpose (2026-09-27): the earlier version of this
  // list named iyzico specifically, on four variables nothing read, which is
  // its own small version of the mistake the schema made with the same name.
  PAYMENT_PROVIDER: 'payment deferred until after go-live (checklist 6A); provider not chosen',
  PAYMENT_PROVIDER_API_KEY: 'payment deferred until after go-live (checklist 6A)',
  PAYMENT_PROVIDER_SECRET_KEY: 'payment deferred until after go-live (checklist 6A)',
  PAYMENT_PROVIDER_BASE_URL: 'payment deferred until after go-live (checklist 6A)',
  PAYMENT_PROVIDER_WEBHOOK_SECRET: 'payment deferred until after go-live (checklist 6A)',

  // Telegram was chosen as the single operator channel. These are the roads not
  // taken; they stay listed so the choice is visible rather than forgotten.
  WHATSAPP_PHONE_NUMBER_ID: 'alert channel not chosen: Telegram is the one',
  WHATSAPP_ACCESS_TOKEN: 'alert channel not chosen: Telegram is the one',
  SLACK_WEBHOOK_URL: 'alert channel not chosen: Telegram is the one',

  // Read by the web app, not the backend: apps/web/next.config.ts hands the
  // API's public paths (/bot, /abonelik/<token>, sign-in) to it.
  API_ORIGIN: 'web app only: where next.config.ts proxies the API public paths',
};

describe('.env.example and the config schema', () => {
  it('documents every variable the schema reads', () => {
    const undocumented = CONFIG_KEYS.filter((key) => !templateKeys.has(key));
    expect(undocumented).toEqual([]);
  });

  /**
   * The other direction matters as much. A variable that only the template knows
   * about is one somebody will carefully fill in for a feature that no longer
   * reads it - a configuration that looks complete and does nothing. That is how
   * HEALTHCHECK_PING_URL sat in this file while no code pinged anything, so the
   * dead man's switch the docs describe did not exist.
   */
  it('offers no variable the schema ignores, beyond the recorded ones', () => {
    const known = new Set(CONFIG_KEYS);
    const unexplained = [...templateKeys].filter((key) => !known.has(key) && !(key in PLANNED));
    expect(unexplained).toEqual([]);
  });

  /** A finished feature should take its variable off the list, not leave it. */
  it('keeps no stale entries in the planned list', () => {
    const known = new Set(CONFIG_KEYS);
    const stale = Object.keys(PLANNED).filter((key) => known.has(key) || !templateKeys.has(key));
    expect(stale).toEqual([]);
  });
});
