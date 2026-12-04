import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPasswordAuthProvider, issueAccessToken, openToken } from '@mr/core';
import type { Database } from '@mr/db';
import { startSmtpSink } from '@mr/delivery';
import {
  deleteMailbox,
  getMailbox,
  postMailboxDetect,
  postMailboxTest,
  putMailbox,
  type MailboxDeps,
} from './mailbox-routes.js';

/**
 * Connecting the firm's sending mailbox.
 *
 * The request body carries a real mailbox password, which makes this the most
 * sensitive endpoint in the product that is not about client data. Three things
 * have to hold and each is one careless line from not holding:
 *
 *   1. The password is sealed against the firm before it reaches the database,
 *      so a ciphertext moved to another firm's row fails to open.
 *   2. It is never returned - not by the read, not by the error path.
 *   3. Nothing is stored until the connection has been opened and the login
 *      accepted, because an untested mailbox fails hours later in the worker.
 *
 * The SMTP conversation runs against a sink on 127.0.0.1 (`startSmtpSink`), so
 * the real nodemailer client does everything it would do against a provider and
 * nothing leaves the machine - the test rules forbid a live request outright.
 */

vi.mock('@mr/db', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    resolveMembership: vi.fn(),
    connectMailbox: vi.fn(async () => ({ emailAccountId: 'ea-1', replaced: false })),
    loadMailbox: vi.fn(async () => null),
    revokeMailbox: vi.fn(async () => ({ revoked: true })),
  };
});

type Mock = ReturnType<typeof vi.fn>;
async function stubs(): Promise<Record<string, Mock>> {
  return (await import('@mr/db')) as unknown as Record<string, Mock>;
}

const SECRET = 'a-long-enough-secret-for-the-mailbox-route-tests-0123456789';
const USER = '33333333-3333-4333-8333-333333333333';
const ORG = '11111111-1111-4111-8111-111111111111';
const KEY = Buffer.alloc(32, 7);
const PASSWORD = 'uygulama-sifresi';

/**
 * The routes as a developer runs them, talking to a real SMTP server on
 * 127.0.0.1 - which is the only honest way to test that a refused login stores
 * nothing. Production refuses a loopback address outright; that rule has its own
 * test below, driven through `deps()` without the flag.
 */
function deps(): MailboxDeps {
  return {
    db: {} as Database,
    auth: createPasswordAuthProvider({ secret: SECRET }),
    encryptionKey: KEY,
    allowUnsafeSmtpTarget: true,
  };
}

/** The same routes as they are configured in production. */
function productionDeps(): MailboxDeps {
  return {
    db: {} as Database,
    auth: createPasswordAuthProvider({ secret: SECRET }),
    encryptionKey: KEY,
  };
}

function member(role: 'owner' | 'lawyer' | 'assistant' = 'owner') {
  return {
    userId: USER,
    orgId: ORG,
    role,
    username: 'avukat',
    planKey: 'buro',
    subscriptionStatus: 'active',
    periodEnd: null,
    subscriptionLive: true,
    pendingLegal: [], passwordUpdatedAt: new Date(0),
  };
}

async function bearer(): Promise<string> {
  const { token } = await issueAccessToken({ userId: USER, username: 'avukat' }, { secret: SECRET });
  return `Bearer ${token}`;
}

function body(response: { body: string }): Record<string, unknown> {
  return JSON.parse(response.body) as Record<string, unknown>;
}

beforeEach(() => vi.clearAllMocks());

describe('connecting a mailbox', () => {
  it('stores the connection once the server has accepted the login', async () => {
    const s = await stubs();
    s['resolveMembership']?.mockResolvedValue(member());
    const sink = await startSmtpSink({ credentials: { user: 'avukat@buro.av.tr', pass: PASSWORD } });

    try {
      const response = await putMailbox(deps(), await bearer(), {
        adres: 'avukat@buro.av.tr',
        sunucu: '127.0.0.1',
        port: sink.port,
        guvenlik: 'starttls',
        kullaniciAdi: 'avukat@buro.av.tr',
        sifre: PASSWORD,
      });

      expect(response.status).toBe(200);
      expect(body(response)['baglandi']).toBe(true);
      expect(s['connectMailbox']).toHaveBeenCalled();
    } finally {
      await sink.close();
    }
  });

  /**
   * The package gate's refusal reaches the owner as a sentence, not a 500. It is
   * matched by SQLSTATE on the cause chain: the regular expression this replaced
   * read the query wrapper's message, which never carries the database's words.
   */
  it('says why when the database refuses the mailbox for the package', async () => {
    const s = await stubs();
    s['resolveMembership']?.mockResolvedValue(member());
    const cause = Object.assign(new Error('Müvekkile gönderim şu an açık değil.'), { code: '42501' });
    s['connectMailbox']?.mockRejectedValueOnce(new Error('Failed query: insert into email_accounts', { cause }));
    const sink = await startSmtpSink({ credentials: { user: 'avukat@buro.av.tr', pass: PASSWORD } });

    try {
      const response = await putMailbox(deps(), await bearer(), {
        adres: 'avukat@buro.av.tr',
        sunucu: '127.0.0.1',
        port: sink.port,
        guvenlik: 'starttls',
        kullaniciAdi: 'avukat@buro.av.tr',
        sifre: PASSWORD,
      });

      expect(response.status).toBe(403);
      expect(String(body(response)['error'])).toMatch(/Müvekkile gönderim şu an açık değil/);
    } finally {
      await sink.close();
    }
  });

  /**
   * Sealed against the org id, so a ciphertext lifted into another firm's row
   * fails to open rather than letting them send as this one. The plaintext must
   * not appear anywhere in what the database layer is handed.
   */
  it('seals the password against the firm, and hands over no plaintext', async () => {
    const s = await stubs();
    s['resolveMembership']?.mockResolvedValue(member());
    const sink = await startSmtpSink({ credentials: { user: 'avukat@buro.av.tr', pass: PASSWORD } });

    try {
      await putMailbox(deps(), await bearer(), {
        adres: 'avukat@buro.av.tr',
        sunucu: '127.0.0.1',
        port: sink.port,
        guvenlik: 'starttls',
        kullaniciAdi: 'avukat@buro.av.tr',
        sifre: PASSWORD,
      });

      const stored = s['connectMailbox']?.mock.calls[0]?.[2] as { passwordCiphertext: string };
      expect(stored.passwordCiphertext).not.toContain(PASSWORD);
      expect(JSON.stringify(s['connectMailbox']?.mock.calls)).not.toContain(PASSWORD);

      // It opens for this firm...
      expect(openToken(stored.passwordCiphertext, KEY, { aad: ORG })).toBe(PASSWORD);
      // ...and not for another, which is the whole point of the AAD.
      expect(() =>
        openToken(stored.passwordCiphertext, KEY, { aad: '22222222-2222-4222-8222-222222222222' }),
      ).toThrow();
    } finally {
      await sink.close();
    }
  });

  /**
   * An untested connection fails in the worker, hours later, after a lawyer has
   * approved a letter - and at that point nobody can say which of five fields
   * is wrong.
   */
  it('stores nothing when the server refuses the login', async () => {
    const s = await stubs();
    s['resolveMembership']?.mockResolvedValue(member());
    const sink = await startSmtpSink({ credentials: { user: 'avukat@buro.av.tr', pass: 'baska-sifre' } });

    try {
      const response = await putMailbox(deps(), await bearer(), {
        adres: 'avukat@buro.av.tr',
        sunucu: '127.0.0.1',
        port: sink.port,
        guvenlik: 'starttls',
        kullaniciAdi: 'avukat@buro.av.tr',
        sifre: PASSWORD,
      });

      expect(response.status).toBe(400);
      expect(body(response)['baglandi']).toBe(false);
      expect(String(body(response)['error'])).toMatch(/şifre|kullanıcı/i);
      // The cause as a word, which is what the panel words per provider.
      expect(body(response)['sorun']).toBe('auth');
      expect(s['connectMailbox']).not.toHaveBeenCalled();
    } finally {
      await sink.close();
    }
  });

  /**
   * Connecting a mailbox grants standing authority to send as the firm. That is
   * a decision about the firm's identity, not part of preparing a draft, and
   * every lawyer in a busy office having it is one phishing email away from a
   * problem. The database says the same thing; this is the message.
   */
  it('refuses anybody but the owner, before opening a socket', async () => {
    const s = await stubs();
    s['resolveMembership']?.mockResolvedValue(member('lawyer'));

    await expect(
      putMailbox(deps(), await bearer(), {
        adres: 'avukat@buro.av.tr',
        // A port nothing is listening on: if the role check happened after the
        // connection attempt, this test would hang rather than fail.
        sunucu: '127.0.0.1',
        port: 1,
        guvenlik: 'tls',
        kullaniciAdi: 'avukat@buro.av.tr',
        sifre: PASSWORD,
      }),
    ).rejects.toThrow();

    expect(s['connectMailbox']).not.toHaveBeenCalled();
  });

  /**
   * A URL or a `host:port` is what somebody pastes out of a provider's help
   * page, and both fail at connect time with an error naming DNS rather than
   * the field that is wrong.
   */
  it('refuses a server name that is a URL, and says which box to fix', async () => {
    const s = await stubs();
    s['resolveMembership']?.mockResolvedValue(member());

    for (const sunucu of ['https://smtp.gmail.com', 'smtp.gmail.com:465', 'smtp gmail com']) {
      const response = await putMailbox(deps(), await bearer(), {
        adres: 'avukat@buro.av.tr',
        sunucu,
        port: 465,
        guvenlik: 'tls',
        kullaniciAdi: 'avukat@buro.av.tr',
        sifre: PASSWORD,
      });
      expect(response.status, sunucu).toBe(400);
    }
    expect(s['connectMailbox']).not.toHaveBeenCalled();
  });

  it('refuses a body with fields nobody asked for', async () => {
    const s = await stubs();
    s['resolveMembership']?.mockResolvedValue(member());

    const response = await putMailbox(deps(), await bearer(), {
      adres: 'avukat@buro.av.tr',
      sunucu: 'smtp.example.test',
      port: 465,
      guvenlik: 'tls',
      kullaniciAdi: 'avukat@buro.av.tr',
      sifre: PASSWORD,
      provider: 'gmail',
    });

    expect(response.status).toBe(400);
    expect(s['connectMailbox']).not.toHaveBeenCalled();
  });

  it('never writes the address or the password to the log', async () => {
    const s = await stubs();
    s['resolveMembership']?.mockResolvedValue(member());
    const sink = await startSmtpSink({ credentials: { user: 'avukat@buro.av.tr', pass: PASSWORD } });
    const logs: Record<string, unknown>[] = [];

    try {
      await putMailbox({ ...deps(), log: (event) => logs.push(event) }, await bearer(), {
        adres: 'avukat@buro.av.tr',
        sunucu: '127.0.0.1',
        port: sink.port,
        guvenlik: 'starttls',
        kullaniciAdi: 'avukat@buro.av.tr',
        sifre: PASSWORD,
      });

      const written = JSON.stringify(logs);
      expect(written).not.toContain('avukat@buro.av.tr');
      expect(written).not.toContain(PASSWORD);
      expect(written).toContain('127.0.0.1');
    } finally {
      await sink.close();
    }
  });
});

describe('testing a connection without saving it', () => {
  it('opens the connection, logs in, and stores nothing', async () => {
    const s = await stubs();
    s['resolveMembership']?.mockResolvedValue(member());
    const sink = await startSmtpSink({ credentials: { user: 'avukat@buro.av.tr', pass: PASSWORD } });

    try {
      const response = await postMailboxTest(deps(), await bearer(), {
        adres: 'avukat@buro.av.tr',
        sunucu: '127.0.0.1',
        port: sink.port,
        guvenlik: 'starttls',
        kullaniciAdi: 'avukat@buro.av.tr',
        sifre: PASSWORD,
      });

      expect(response.status).toBe(200);
      expect(body(response)['baglandi']).toBe(true);
      expect(s['connectMailbox']).not.toHaveBeenCalled();
      // Nothing was delivered: `verify` performs EHLO and AUTH and stops.
      expect(sink.messages).toHaveLength(0);
    } finally {
      await sink.close();
    }
  });

  /**
   * Warnings rather than refusals: a firm's own server may legitimately do any
   * of this, and refusing to save a connection we merely disapprove of would be
   * us guessing about their infrastructure.
   */
  it('warns about the settings that fail silently rather than loudly', async () => {
    const s = await stubs();
    s['resolveMembership']?.mockResolvedValue(member());
    const sink = await startSmtpSink({ credentials: { user: 'baska@gmail.com', pass: PASSWORD } });

    try {
      const response = await postMailboxTest(deps(), await bearer(), {
        adres: 'avukat@buro.av.tr',
        sunucu: '127.0.0.1',
        port: sink.port,
        guvenlik: 'starttls',
        kullaniciAdi: 'baska@gmail.com',
        sifre: 'abcd efgh ijkl mnop',
      });

      const warnings = (body(response)['uyarilar'] ?? []) as string[];
      expect(warnings.join(' ')).toContain('boşluk');
    } finally {
      await sink.close();
    }
  });
});

describe('reading and removing it', () => {
  /**
   * `loadMailbox` does not select the sealed column and mr_app is not granted
   * it, so there is nothing for this route to leak. Asserted anyway: the
   * cheapest place to notice a column being added back to the select is here.
   */
  it('returns the connection without the password', async () => {
    const s = await stubs();
    s['resolveMembership']?.mockResolvedValue(member());
    s['loadMailbox']?.mockResolvedValue({
      id: 'ea-1',
      emailAddress: 'avukat@buro.av.tr',
      host: 'smtp.office365.com',
      port: 587,
      security: 'starttls',
      username: 'avukat@buro.av.tr',
      connectedAt: new Date('2026-09-20T09:00:00Z'),
      lastErrorAt: null,
      lastError: null,
    });

    const response = await getMailbox(deps(), await bearer());
    const payload = body(response);

    expect(payload['postaKutusu']).toMatchObject({ sunucu: 'smtp.office365.com', saglayici: 'microsoft' });
    expect(JSON.stringify(payload)).not.toContain('sifre"');
    expect(JSON.stringify(payload)).not.toContain('ciphertext');
  });

  it('offers the provider list, so the panel does not keep its own truth', async () => {
    const s = await stubs();
    s['resolveMembership']?.mockResolvedValue(member());

    const payload = body(await getMailbox(deps(), await bearer()));
    const providers = payload['saglayicilar'] as { id: string }[];

    expect(providers.map((p) => p.id)).toContain('hosting');
  });

  /**
   * Withdrawing our standing permission to send as the firm outlives the
   * subscription: a firm that has stopped paying is the one most likely to want
   * it. The password goes with it, through a trigger rather than through code
   * that has to remember.
   */
  it('lets a lapsed firm disconnect, and says the password was dropped', async () => {
    const s = await stubs();
    s['resolveMembership']?.mockResolvedValue({ ...member(), subscriptionLive: false, subscriptionStatus: 'expired' });

    const response = await deleteMailbox(deps(), await bearer());

    expect(response.status).toBe(200);
    expect(String(body(response)['notTr'])).toContain('şifre');
    expect(s['revokeMailbox']).toHaveBeenCalledWith({}, ORG, USER);
  });
});

/**
 * What production refuses before it opens a socket.
 *
 * These two routes are the only place this server connects to a host and port the
 * caller chose, and the replies are specific enough to be an oracle: nothing
 * listening, wrong password and bad certificate are three different messages. An
 * authenticated firm could have mapped somebody else's network one request at a
 * time, from our fixed egress address - the one the crawler's whole politeness
 * contract depends on (red line #5).
 *
 * Driven through `productionDeps()`, without the flag the rest of this file uses,
 * so the rule that ships is the rule under test.
 */
describe('what production will not connect to', () => {
  const good = {
    adres: 'avukat@buro.av.tr',
    sunucu: 'smtp.buro.av.tr',
    port: 587,
    guvenlik: 'starttls' as const,
    kullaniciAdi: 'avukat@buro.av.tr',
    sifre: PASSWORD,
  };

  it('refuses a port no mail server listens on, without connecting', async () => {
    const s = await stubs();
    s['resolveMembership']?.mockResolvedValue(member());

    for (const port of [22, 5432, 6379, 8080, 52869]) {
      const response = await postMailboxTest(productionDeps(), await bearer(), { ...good, port });
      expect(response.status, `port ${port}`).toBe(400);
      expect(String(body(response)['error'])).toContain('Port');
    }

    // Nothing was stored and nothing was dialled: the refusal is before the socket.
    expect(s['connectMailbox']).not.toHaveBeenCalled();
  });

  it('accepts the four ports a mail server does listen on', async () => {
    const s = await stubs();
    s['resolveMembership']?.mockResolvedValue(member());

    for (const port of [25, 465, 587, 2525]) {
      const response = await postMailboxTest(productionDeps(), await bearer(), { ...good, port });
      // It gets past validation and fails at connect time instead, which is the
      // only thing being asserted: the guard let it through.
      expect(String(body(response)['error'] ?? ''), `port ${port}`).not.toContain('Port');
    }
  });

  it('refuses this machine and the private ranges', async () => {
    const s = await stubs();
    s['resolveMembership']?.mockResolvedValue(member());

    const ours = [
      '127.0.0.1',
      'localhost',
      'mail.localhost',
      '10.0.0.5',
      '172.16.9.1',
      '192.168.1.20',
      // The cloud metadata address, which is the one an SSRF is usually after.
      '169.254.169.254',
      '100.64.0.1',
    ];

    for (const sunucu of ours) {
      const response = await postMailboxTest(productionDeps(), await bearer(), { ...good, sunucu });
      expect(response.status, sunucu).toBe(400);
      expect(body(response)['alan'], sunucu).toBe('sunucu');
    }

    // IPv6 literals never reach the address rule: `hostField` allows only
    // letters, digits, dots and hyphens, so a colon fails the shape check first.
    // Refused either way, which is what matters.
    for (const sunucu of ['::1', 'fd00::1', 'fe80::1']) {
      const response = await postMailboxTest(productionDeps(), await bearer(), { ...good, sunucu });
      expect(response.status, sunucu).toBe(400);
    }

    expect(s['connectMailbox']).not.toHaveBeenCalled();
  });

  it('refuses them on the saving route too, not only the test route', async () => {
    const s = await stubs();
    s['resolveMembership']?.mockResolvedValue(member());

    const response = await putMailbox(productionDeps(), await bearer(), { ...good, sunucu: '127.0.0.1' });

    expect(response.status).toBe(400);
    expect(s['connectMailbox']).not.toHaveBeenCalled();
  });
});

describe('finding the provider from the address', () => {
  it('answers with the candidates to try, in the words of the panel', async () => {
    const s = await stubs();
    s['resolveMembership']?.mockResolvedValue(member());
    const detect = vi.fn(async () => ({
      presetId: 'hosting',
      via: 'mx' as const,
      candidates: [{ host: 'mail.buro.av.tr', port: 465, security: 'tls' as const }],
    }));

    const response = await postMailboxDetect({ ...productionDeps(), detect }, await bearer(), {
      adres: 'avukat@buro.av.tr',
    });

    expect(response.status).toBe(200);
    expect(body(response)).toEqual({
      saglayici: 'hosting',
      kaynak: 'mx',
      sifreyleGirisKapali: false,
      adaylar: [{ sunucu: 'mail.buro.av.tr', port: 465, guvenlik: 'tls' }],
    });
    expect(detect).toHaveBeenCalledWith('avukat@buro.av.tr');
  });

  it('knows a public mail domain without any lookup', async () => {
    const s = await stubs();
    s['resolveMembership']?.mockResolvedValue(member());

    const response = await postMailboxDetect(productionDeps(), await bearer(), { adres: 'buro@gmail.com' });

    expect(body(response)['saglayici']).toBe('google');
    expect(body(response)['adaylar']).toEqual([{ sunucu: 'smtp.gmail.com', port: 465, guvenlik: 'tls' }]);
  });

  it('is a question for the owner, like connecting is', async () => {
    const s = await stubs();
    s['resolveMembership']?.mockResolvedValue(member('lawyer'));
    const detect = vi.fn();

    await expect(
      postMailboxDetect({ ...productionDeps(), detect }, await bearer(), { adres: 'a@b.com' }),
    ).rejects.toThrow();
    expect(detect).not.toHaveBeenCalled();
  });
});
