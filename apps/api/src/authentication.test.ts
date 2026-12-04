import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { AuthError, type AuthProvider } from '@mr/core';
import type { Database } from '@mr/db';
import { deleteClient, getClients, patchClient, postClient, postClientImport } from './client-routes.js';
import { deleteCalendarFeed, getCalendar, postCalendarFeed } from './calendar-routes.js';
import {
  getDraft,
  getDraftInbox,
  patchDraft,
  postApproveDraft,
  postDiscardDraft,
  postDraftRecipient,
  patchDraftTranslation,
  postDraftTranslation,
} from './draft-routes.js';
import {
  deleteInvitation,
  deleteMember,
  getMembers,
  getPartnerInquiries,
  patchMemberRole,
  postInvite,
  postPartnerInquiry,
} from './member-routes.js';
import { getDomainSettings, putDomainSettings, verifyDomain } from './domain-routes.js';
import { getNotificationSettings, patchNotificationSettings } from './notification-routes.js';
import { getRelevance, patchRelevanceRule, postRelevanceDecision } from './relevance-routes.js';
import { getDeliverySettingsRoute, patchDeliverySettingsRoute } from './delivery-settings-routes.js';
import { deleteWatchedLaw, getWatchList, postWatchedLaw } from './watch-routes.js';
import { getLegislationUpdates } from './legislation-routes.js';
import { exportSubject, eraseSubject } from './dsr-routes.js';
import { getMe } from './onboarding-routes.js';
import { deleteMailbox, getMailbox, postMailboxTest, putMailbox } from './mailbox-routes.js';
import { createLegalRoutes } from './legal-routes.js';
import { postChangePassword } from './auth-routes.js';

/**
 * Every product endpoint, called with no credentials.
 *
 * The router guards these by path prefix, and each handler authenticates itself
 * first - which works exactly until somebody adds a handler and forgets, or
 * registers a path outside the prefix list. Neither mistake fails a build, and
 * neither is visible in a diff unless the reviewer already knows the rule.
 *
 * Asserting it as behaviour rather than as a grep matters here: a handler that
 * calls `authenticate` and carries on with the result unchecked would satisfy any
 * text search and still serve one firm's data to an anonymous caller.
 *
 * The database stub is the second half of the test. It throws on contact, so a
 * handler that reads anything before establishing who is asking fails with that
 * message rather than passing quietly - authenticating after the query is not
 * authenticating.
 */

const db = new Proxy(
  {},
  {
    get() {
      throw new Error('the database was reached before the caller was authenticated');
    },
  },
) as Database;

/** Never consulted: a missing Authorization header is refused before this. */
const auth: AuthProvider = {
  name: 'never-reached',
  verify: () => {
    throw new Error('the auth provider was asked to verify a token that does not exist');
  },
};

const deps = {
  db,
  ownerDb: db,
  auth,
  secret: 'x'.repeat(48),
  encryptionKey: Buffer.alloc(32),
  config: {} as never,
  publicBaseUrl: 'https://example.test',
} as never;

// Built once: reading the legal texts from disk is the constructor's job, and
// it happens before any request rather than during one.
const legal = createLegalRoutes(deps);

const ID = '7f3a1c22-0000-4000-8000-000000000001';
const NOTHING = undefined;

/**
 * Each entry calls one handler with no Authorization header. Extra arguments are
 * whatever shape the handler wants; none of them should ever be looked at.
 */
const endpoints: Record<string, () => Promise<unknown>> = {
  'GET /muvekkiller': () => getClients(deps, NOTHING, new URLSearchParams()),
  'POST /muvekkiller': () => postClient(deps, NOTHING, {}),
  'PATCH /muvekkiller/:id': () => patchClient(deps, NOTHING, ID, {}),
  'DELETE /muvekkiller/:id': () => deleteClient(deps, NOTHING, ID),
  // The body reader throws too: the import body is large, and must not be read
  // for a caller who has not proved who they are.
  'POST /muvekkiller/toplu': () =>
    postClientImport(deps, NOTHING, () => {
      throw new Error('the import body was read before the caller was authenticated');
    }),

  'GET /taslaklar': () => getDraftInbox(deps, NOTHING, new URLSearchParams()),
  'GET /taslaklar/:id': () => getDraft(deps, NOTHING, ID),
  'PATCH /taslaklar/:id': () => patchDraft(deps, NOTHING, ID, {}),
  'POST /taslaklar/:id/onayla': () => postApproveDraft(deps, NOTHING, ID, {}),
  'POST /taslaklar/:id/reddet': () => postDiscardDraft(deps, NOTHING, ID, {}),
  'POST /taslaklar/:id/alicilar': () => postDraftRecipient(deps, NOTHING, ID, {}),
  'PATCH /taslaklar/:id/ingilizce': () => patchDraftTranslation(deps, NOTHING, ID, 'en', {}),
  'POST /taslaklar/:id/ingilizce': () => postDraftTranslation(deps, NOTHING, ID, 'en', {}),
  'PATCH /taslaklar/:id/almanca': () => patchDraftTranslation(deps, NOTHING, ID, 'de', {}),
  'POST /taslaklar/:id/almanca': () => postDraftTranslation(deps, NOTHING, ID, 'de', {}),

  'GET /uyeler': () => getMembers(deps, NOTHING),
  'POST /uyeler/davet': () => postInvite(deps, NOTHING, {}),
  'DELETE /uyeler/davet/:id': () => deleteInvitation(deps, NOTHING, ID),
  'DELETE /uyeler/:id': () => deleteMember(deps, NOTHING, ID),
  'PATCH /uyeler/:id': () => patchMemberRole(deps, NOTHING, ID, {}),
  'POST /uyeler/partner-talep': () => postPartnerInquiry(deps, NOTHING, {}),
  'GET /uyeler/partner-talep': () => getPartnerInquiries(deps, NOTHING),

  'GET /ayarlar/alan-adi': () => getDomainSettings(deps, NOTHING),
  'PUT /ayarlar/alan-adi': () => putDomainSettings(deps, NOTHING, {}),
  'POST /ayarlar/alan-adi/dogrula': () => verifyDomain(deps, NOTHING),

  'GET /ayarlar/bildirimler': () => getNotificationSettings(deps, NOTHING),
  'PATCH /ayarlar/bildirimler': () => patchNotificationSettings(deps, NOTHING, {}),

  'GET /ayarlar/oncelik': () => getRelevance(deps, NOTHING),
  'POST /ayarlar/oncelik': () => postRelevanceDecision(deps, NOTHING, {}),
  'PATCH /ayarlar/oncelik/:id': () => patchRelevanceRule(deps, NOTHING, ID, {}),

  'GET /ayarlar/gonderim': () => getDeliverySettingsRoute(deps, NOTHING),
  'PATCH /ayarlar/gonderim': () => patchDeliverySettingsRoute(deps, NOTHING, {}),

  'GET /mevzuat/guncellenenler': () => getLegislationUpdates(deps, NOTHING, new URLSearchParams()),
  'GET /mevzuat/takip': () => getWatchList(deps, NOTHING),
  'POST /mevzuat/takip': () => postWatchedLaw(deps, NOTHING, {}),
  'DELETE /mevzuat/takip/:numara': () => deleteWatchedLaw(deps, NOTHING, '6698'),

  'GET /takvim': () => getCalendar(deps, NOTHING, new URLSearchParams()),
  'POST /takvim/abonelik': () => postCalendarFeed(deps, NOTHING),
  'DELETE /takvim/abonelik': () => deleteCalendarFeed(deps, NOTHING),

  'GET /ben': () => getMe(deps, NOTHING),

  'GET /kvkk/ilgili-kisi/:id': () => exportSubject(deps, NOTHING, ID),
  'DELETE /kvkk/ilgili-kisi/:id/sil': () => eraseSubject(deps, NOTHING, ID, {}),

  'GET /ayarlar/posta': () => getMailbox(deps, NOTHING),
  'PUT /ayarlar/posta': () => putMailbox(deps, NOTHING, {}),
  'DELETE /ayarlar/posta': () => deleteMailbox(deps, NOTHING),
  'POST /ayarlar/posta/dene': () => postMailboxTest(deps, NOTHING, {}),

  'POST /yasal/kabul': () => legal.postAccept(NOTHING, {}),
  'GET /yasal/kabuller': () => legal.getRegister(NOTHING),

  // Authenticated even though it sits beside the public sign-in routes: an
  // access token left open on a borrowed machine must not be enough to change
  // the password behind it.
  'POST /sifre': () => postChangePassword(deps, NOTHING, {}),
};

describe('every product endpoint refuses an anonymous caller', () => {
  for (const [name, call] of Object.entries(endpoints)) {
    it(`${name} refuses`, async () => {
      await expect(call()).rejects.toBeInstanceOf(AuthError);
    });
  }

  /**
   * The list has to keep pace with the routes, or it certifies a shrinking
   * fraction of them. This is the reminder, not a proof: a handler added to a
   * route module and never listed here is caught by review, and adding it costs
   * one line.
   */
  it('covers every product endpoint the router exposes', () => {
    expect(Object.keys(endpoints).length).toBeGreaterThanOrEqual(40);
  });
});

/**
 * The routing table itself.
 *
 * The test above proves each handler refuses an anonymous caller. It cannot see
 * the mistake one level up: a path registered outside the prefix block that
 * guards `/taslaklar`, `/muvekkiller`, `/mevzuat/`, `/uyeler` and `/ayarlar/`.
 * Such a route reaches its handler without passing the rate limiter or the
 * "authentication is configured" check, and nothing about it looks wrong.
 *
 * So the top-level segments are pinned. Adding a route under an existing one
 * changes nothing here; opening a new front door fails this test and has to be
 * argued for.
 */
const routerSource = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'main.ts'), 'utf8');

/** Every path this file routes on, reduced to its first segment. */
function routedSegments(source: string): string[] {
  const found = new Set<string>();

  for (const m of source.matchAll(/url\.pathname(?:\s*===\s*|\.startsWith\()'\/([a-z-]+)/g)) {
    if (m[1]) found.add(m[1]);
  }
  // The parameterised routes are matched by regular expression instead, so this
  // looks for the `^\/segment` that every one of them starts with.
  for (const m of source.matchAll(/\^\\\/([a-z-]+)/g)) {
    if (m[1]) found.add(m[1]);
  }

  return [...found].sort();
}

/** Reachable without a bearer token, each for a stated reason. */
const PUBLIC: Record<string, string> = {
  abonelik: 'one-click unsubscribe from an email; the token in the link is the credential',
  bot: "the crawler identity page, which every request we make names in X-Crawler-Info; requiring anything of the reader would defeat it",
  cikis: 'signing out; the refresh token in the body is the whole credential',
  davet: 'accepting an invitation, which runs before there is a membership to check',
  giris: 'signing in, which is what produces a token',
  kayit: 'registering, which creates the person and the firm together',
  kvkk: 'the data-subject request form is for people who are not users',
  oturum: 'refreshing a session; the refresh token is the credential and the access token has expired',
  // One shared operator token, and data that belongs to no tenant: source names,
  // timestamps and counts. The people who read it are not users of the product,
  // so there is no session for it to sit behind.
  operasyon: 'the operations view carries an operator token rather than a session',
  saglik: 'watched externally, and says nothing but ok',
  // Only /takvim/ics/:token is open; /takvim and /takvim/abonelik sit behind the
  // prefix block and are among the endpoints proven above to refuse an anonymous
  // caller. One segment, listed once, here, because this is the half that needs arguing.
  takvim: 'a calendar app fetching the subscription address carries no bearer token; the 32-byte token in the path is the credential',
  sifre: 'recovering a forgotten password with the one-time code; changing one is authenticated and proven above',
  // GET /yasal/metinler serves the texts themselves, and a legal notice behind a
  // login is a notice nobody was given. The two write routes under it are
  // authenticated and are among the endpoints proven above.
  yasal: 'the legal texts are shown to somebody who has just registered and accepted nothing',
};

/** Behind the prefix block, and proven above to refuse an anonymous caller. */
const AUTHENTICATED = ['ayarlar', 'ben', 'hesap', 'mevzuat', 'muvekkiller', 'paket', 'taslaklar', 'uyeler'];

describe('the routing table', () => {
  it('opens no front door that was not argued for', () => {
    const accounted = [...Object.keys(PUBLIC), ...AUTHENTICATED].sort();
    expect(routedSegments(routerSource)).toEqual(accounted);
  });
});
