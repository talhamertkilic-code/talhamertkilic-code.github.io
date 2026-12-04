import { z } from 'zod';
import {
  MAILBOX_ADMIN_ROLES,
  loggableError,
  requireRole,
  sealToken,
  type AuthProvider,
} from '@mr/core';
import { connectMailbox, loadMailbox, revokeMailbox, type Database } from '@mr/db';
import {
  SMTP_PROVIDER_PRESETS,
  detectMailProvider,
  mailboxWarnings,
  presetForHost,
  verifySmtpConnection,
  type SmtpSettings,
} from '@mr/delivery';
import { authenticate } from './authenticate.js';
import { databaseError } from './client-routes.js';
import type { HttpResponse } from './unsubscribe.js';
import { parseBody } from './validation.js';

/**
 * Connecting the firm's sending mailbox.
 *
 * This replaced an OAuth handshake, and the shape of the problem changed with
 * it. The old flow's whole difficulty was that the callback arrived from Google
 * on a different origin carrying no session, so a single-use `state` was the
 * only thing linking it back to a firm - get that wrong and any Google account
 * could be attached to any law firm on the platform.
 *
 * None of that exists here. This is one authenticated PUT from the owner. What
 * takes its place is a different care: the request body contains a password in
 * the clear, it is the firm's real mailbox password, and it must be sealed
 * before it touches a column and never read back afterwards.
 *
 * So three rules hold throughout:
 *
 *   1. The connection is tested before it is stored. A mailbox saved untested
 *      fails hours later, in the worker, after a lawyer approved a letter - and
 *      at that point nobody can tell which of five fields is wrong.
 *   2. The password is sealed against the org id, so a ciphertext moved to
 *      another firm's row fails to open rather than letting them send as this one.
 *   3. Nothing ever returns it. `loadMailbox` does not select the column, and
 *      mr_app is not granted it.
 */

export interface MailboxDeps {
  db: Database;
  auth: AuthProvider;
  /** TOKEN_ENCRYPTION_KEY, decoded. Without it a mailbox cannot be stored at all. */
  encryptionKey: Buffer;
  tokenKeyVersion?: number;
  log?: (event: Record<string, unknown>) => void;
  /**
   * Connect to any host and any port, not just a real mail server's.
   * **Never true in production.**
   *
   * Both halves of the guard are lifted together because both are in the way of
   * the same thing: the test suite drives these routes against a real SMTP server
   * on 127.0.0.1 and an ephemeral port, which is the only honest way to test that
   * a refused login stores nothing. Production needs neither - a firm's mail
   * server is not on this machine and not on port 52869.
   *
   * A parameter rather than an `if (NODE_ENV)` inside the check, so the exception
   * is visible at the call site: the only place that passes `true` is a test, and
   * `main.ts` passes it only when the process is not production. Absent means
   * false, so forgetting it fails in the safe direction.
   */
  allowUnsafeSmtpTarget?: boolean | undefined;
}

function json(status: number, payload: unknown): HttpResponse {
  return {
    status,
    contentType: 'application/json; charset=utf-8',
    body: JSON.stringify(payload),
    // The request body carries a password; the response must not be cached even
    // though it does not repeat one.
    headers: { 'Cache-Control': 'no-store, private' },
  };
}

/**
 * A hostname, not a URL and not `host:port`.
 *
 * Both of those are what somebody pastes out of a provider's help page, and both
 * fail at connect time with an error naming DNS rather than the field that is
 * wrong. Refused here, where the message can say which box to fix.
 */
const hostField = z
  .string()
  .trim()
  .min(3)
  .max(253)
  .regex(
    /^[a-zA-Z0-9]([a-zA-Z0-9.-]*[a-zA-Z0-9])?$/,
    'Sunucu adı yalnızca sunucu olmalı: "smtp.ornek.com" gibi. Başına https:// ya da sonuna :465 yazmayın.',
  );

/**
 * Ports a mail server actually listens on.
 *
 * The field used to accept 1-65535, which turned "test this mailbox" into "open a
 * connection to any port on any host and tell me what happened". The replies are
 * specific enough to be an oracle - nothing listening, wrong password, bad
 * certificate are three different messages - so an authenticated firm could map
 * somebody else's network one request at a time, from our fixed egress address.
 *
 * Submission is 587, implicit TLS is 465, legacy relay is 25, and 2525 is what a
 * provider offers when a host blocks 25. There is no fifth answer: a mail server
 * on another port cannot receive mail from anybody else either.
 */
const SMTP_PORTS = [25, 465, 587, 2525] as const;

/**
 * A target that is not a mail server, refused before we open a socket.
 *
 * Two rules, together because they defend the same thing: the port must be one a
 * mail server listens on, and the address must not be our own network.
 *
 * `hostField` already rejects a URL or a `host:port`, which is a usability check.
 * This is the security one: loopback, link-local and the private ranges are our
 * own network seen from our own server, and a firm's mail server is never there.
 * Checked as a literal because that is the cheap and honest half - a hostname
 * that resolves to 127.0.0.1 still gets through, and the port allowlist is what
 * makes that uninteresting.
 *
 * Deliberately not enforced in `packages/delivery`: the library talks to whatever
 * it is told to, which is how the test suite runs a real SMTP server on
 * 127.0.0.1. The trust boundary is this route, so the rule lives here.
 */
function mailboxTargetProblem(input: { sunucu: string; port: number }): string | null {
  if (!(SMTP_PORTS as readonly number[]).includes(input.port)) {
    return `Port ${SMTP_PORTS.join(', ')} değerlerinden biri olmalı. Sağlayıcınız başka bir port veriyorsa bize yazın.`;
  }

  const lower = input.sunucu.trim().toLowerCase();

  if (lower === 'localhost' || lower.endsWith('.localhost') || lower.endsWith('.local')) {
    return 'Sunucu adresi bu makinenin kendisi olamaz. Sağlayıcınızın giden posta sunucusunu yazın.';
  }

  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(lower);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    const privateRange =
      a === 127 || // loopback
      a === 0 ||
      a === 10 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 169 && b === 254) || // link-local, and the cloud metadata address
      (a === 100 && b >= 64 && b <= 127) || // carrier-grade NAT
      a >= 224; // multicast and reserved
    if (privateRange) {
      return 'Sunucu adresi özel bir ağ adresi olamaz. Sağlayıcınızın giden posta sunucusunu yazın.';
    }
  }

  // IPv6 loopback and unique-local, in the forms a person would type.
  if (lower === '::1' || lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80')) {
    return 'Sunucu adresi özel bir ağ adresi olamaz. Sağlayıcınızın giden posta sunucusunu yazın.';
  }

  return null;
}

const mailboxSchema = z
  .object({
    adres: z.email({ error: 'Gönderen adresi geçerli bir e-posta olmalı.' }).max(254),
    sunucu: hostField,
    port: z.coerce.number().int().min(1).max(65535),
    guvenlik: z.enum(['tls', 'starttls'], { error: '`guvenlik` tls ya da starttls olmalı.' }),
    kullaniciAdi: z.string().trim().min(1).max(254),
    sifre: z.string().min(1, 'Şifre gerekli.').max(512),
    /**
     * Connect although the server's certificate cannot be verified.
     *
     * For the firm on its own server or on shared hosting, where the box very
     * often presents the provider's certificate rather than the firm's. Absent
     * means false, and the panel only offers it after a verification has
     * actually failed on a certificate - never as a setting to tick in advance.
     */
    sertifikayiDogrulama: z.literal(false).optional(),
  })
  .strict();

function settingsFrom(input: z.infer<typeof mailboxSchema>): SmtpSettings {
  return {
    host: input.sunucu.toLowerCase(),
    port: input.port,
    security: input.guvenlik,
    username: input.kullaniciAdi,
    password: input.sifre,
    // `sertifikayiDogrulama: false` is the only value the schema accepts, so
    // its presence is the decision and its absence is the default.
    allowInvalidCert: input.sertifikayiDogrulama === false,
  };
}

/**
 * GET /ayarlar/posta - what is connected, and what could be.
 *
 * The presets travel with the answer rather than being hard-coded in the panel,
 * so a provider that changes a host is one file here instead of a release of the
 * front end. The list is the reason connecting a mailbox is a dropdown and not a
 * support conversation.
 */
export async function getMailbox(
  deps: MailboxDeps,
  authorization: string | undefined,
): Promise<HttpResponse> {
  // Readable by a lapsed firm: seeing which mailbox is connected is part of
  // deciding whether to come back, and part of disconnecting it.
  const user = await authenticate(deps, authorization, { allowLapsed: true });
  const mailbox = await loadMailbox(deps.db, user.orgId);

  return json(200, {
    postaKutusu: mailbox
      ? {
          adres: mailbox.emailAddress,
          sunucu: mailbox.host,
          port: mailbox.port,
          guvenlik: mailbox.security,
          kullaniciAdi: mailbox.username,
          sertifikaDogrulanmiyor: mailbox.allowInvalidCert,
          baglanmaTarihi: mailbox.connectedAt.toISOString(),
          sonHata: mailbox.lastError,
          sonHataTarihi: mailbox.lastErrorAt?.toISOString() ?? null,
          saglayici: presetForHost(mailbox.host)?.id ?? 'custom',
        }
      : null,
    saglayicilar: SMTP_PROVIDER_PRESETS,
    // Stated here because it is the question the screen has to answer before
    // anybody types a password.
    notTr:
      'Şifreniz veritabanında ayrıca şifrelenerek saklanır ve hiçbir ekranda geri gösterilmez. ' +
      'SMTP yalnızca gönderim yapar: gelen kutunuz okunamaz.',
  });
}

const detectSchema = z.object({ adres: z.email().max(254) }).strict();

/**
 * POST /ayarlar/posta/saglayici - which provider an address lives at.
 *
 * So the panel can ask for an address and a password and nothing else. A POST
 * rather than a query string: the address is the firm's, and a query string ends
 * up in access logs. No socket is opened to anything the caller named - the
 * lookups go to our resolver - so this needs no host check, only the limit.
 */
export async function postMailboxDetect(
  deps: MailboxDeps & {
    detect?: typeof detectMailProvider;
  },
  authorization: string | undefined,
  body: unknown,
): Promise<HttpResponse> {
  const user = await authenticate(deps, authorization);
  requireRole(user, MAILBOX_ADMIN_ROLES, 'posta kutusu sağlayıcısını bulma');

  const parsed = parseBody(detectSchema, body);
  if (!parsed.ok) return parsed.response;

  const found = await (deps.detect ?? detectMailProvider)(parsed.data.adres);
  return json(200, {
    saglayici: found?.presetId ?? 'hosting',
    kaynak: found?.via ?? 'guess',
    // Outlook.com and Hotmail: nothing the firm can type will connect.
    sifreyleGirisKapali: found?.passwordLoginClosed === true,
    adaylar: (found?.candidates ?? []).map((candidate) => ({
      sunucu: candidate.host,
      port: candidate.port,
      guvenlik: candidate.security,
    })),
  });
}

/**
 * POST /ayarlar/posta/dene - open the connection and hang up.
 *
 * Separate from saving, because the firm should be able to find out that its
 * password is wrong without replacing a working mailbox with a broken one.
 */
export async function postMailboxTest(
  deps: MailboxDeps,
  authorization: string | undefined,
  body: unknown,
): Promise<HttpResponse> {
  const user = await authenticate(deps, authorization);
  requireRole(user, MAILBOX_ADMIN_ROLES, 'posta kutusu ayarlarını deneme');

  const parsed = parseBody(mailboxSchema, body);
  if (!parsed.ok) return parsed.response;

  const hostProblem = deps.allowUnsafeSmtpTarget === true ? null : mailboxTargetProblem(parsed.data);
  if (hostProblem) return json(400, { error: hostProblem, alan: 'sunucu' });

  const settings = settingsFrom(parsed.data);
  const result = await verifySmtpConnection(settings);
  const warnings = mailboxWarnings({ settings, fromAddress: parsed.data.adres });

  // The host, never the address and never the password: the log answers "did
  // this firm's mailbox test pass?" without becoming a copy of either.
  deps.log?.({ event: 'mailbox_tested', orgId: user.orgId, host: settings.host, ok: result.ok });

  return json(result.ok ? 200 : 400, {
    baglandi: result.ok,
    ...(result.ok
      ? {}
      : {
          error: result.problemTr,
          // The panel offers the certificate checkbox on this and on nothing
          // else: a firm whose password is simply wrong must not be shown a way
          // to weaken TLS instead of fixing it.
          sertifikaSorunu: result.certificate,
          // The cause as a word, so the panel can say it in a lawyer's terms and
          // per provider - `error` is written for whoever edits SMTP_URL.
          sorun: result.problem,
        }),
    uyarilar: warnings,
  });
}

/**
 * PUT /ayarlar/posta - connect, or replace what is connected.
 *
 * The owner alone. Connecting a mailbox grants this system the standing ability
 * to send mail as the firm; that is a decision about the firm's identity, not
 * part of preparing a draft, and every lawyer in a busy office having it is one
 * phishing email away from a problem. The database says the same thing
 * (`email_accounts_actor_must_administer`), so the check here is for the message.
 */
export async function putMailbox(
  deps: MailboxDeps,
  authorization: string | undefined,
  body: unknown,
): Promise<HttpResponse> {
  const user = await authenticate(deps, authorization);
  requireRole(user, MAILBOX_ADMIN_ROLES, 'posta kutusu bağlama');

  const parsed = parseBody(mailboxSchema, body);
  if (!parsed.ok) return parsed.response;

  const hostProblem = deps.allowUnsafeSmtpTarget === true ? null : mailboxTargetProblem(parsed.data);
  if (hostProblem) return json(400, { error: hostProblem, alan: 'sunucu' });

  const settings = settingsFrom(parsed.data);

  // Tested first, always. Storing an untested connection moves the failure to
  // the worker, hours later, where it becomes "the letter you approved was
  // never sent" rather than "this password is wrong".
  const check = await verifySmtpConnection(settings);
  if (!check.ok) {
    deps.log?.({ event: 'mailbox_rejected', orgId: user.orgId, host: settings.host });
    return json(400, {
      baglandi: false,
      error: check.problemTr,
      sertifikaSorunu: check.certificate,
      sorun: check.problem,
      uyarilar: mailboxWarnings({ settings, fromAddress: parsed.data.adres }),
    });
  }

  const keyVersion = deps.tokenKeyVersion ?? 1;

  try {
    const result = await connectMailbox(deps.db, user.orgId, {
      userId: user.userId,
      emailAddress: parsed.data.adres,
      host: settings.host,
      port: settings.port,
      security: settings.security,
      username: settings.username,
      allowInvalidCert: settings.allowInvalidCert === true,
      // Sealed against the org that is connecting it, so a ciphertext lifted
      // into another firm's row fails to open rather than letting them send as
      // this one. The plaintext never reaches the database layer.
      passwordCiphertext: sealToken(parsed.data.sifre, deps.encryptionKey, {
        aad: user.orgId,
        keyVersion,
      }),
      tokenKeyVersion: keyVersion,
    });

    deps.log?.({
      event: 'mailbox_connected',
      orgId: user.orgId,
      emailAccountId: result.emailAccountId,
      host: settings.host,
      allowInvalidCert: settings.allowInvalidCert === true,
      replacedPrevious: result.replaced,
    });

    return json(200, {
      baglandi: true,
      degistirildi: result.replaced,
      uyarilar: [
        ...mailboxWarnings({ settings, fromAddress: parsed.data.adres }),
        ...(settings.allowInvalidCert
          ? [
              'Sunucunun sertifikası doğrulanmadan bağlanıldı. Bağlantı şifreli; ' +
                'doğrulanmayan tek şey karşı tarafın kimliği. Hosting firmanız alan adınıza ' +
                'sertifika tanımladığında bu seçeneği kaldırın.',
            ]
          : []),
      ],
      notTr:
        'Posta kutusu bağlandı. Bağlamak gönderim başlatmaz: hiçbir ileti, siz bir taslağı ve ' +
        'alıcı listesini onaylamadan çıkmaz.',
    });
  } catch (error) {
    // The one case worth translating: a firm without client delivery - since
    // 2026-10-05 every package has it, so a firm whose subscription lapsed - and
    // `app.assert_mailbox_in_package` refuses the row. Matched by SQLSTATE on the
    // cause chain: the regular expression this replaced read the query wrapper's
    // message, which never carries the database's sentence. The role check ran
    // before this, so insufficient_privilege here is the package.
    if (databaseError(error)?.code === '42501') {
      deps.log?.({ event: 'mailbox_refused_by_package', orgId: user.orgId });
      return json(403, {
        error:
          'Müvekkile gönderim şu an açık değil: aboneliğiniz ya da deneme süreniz sona ermiş olabilir. ' +
          'Paketinizi yenilediğinizde posta kutusunu bağlayabilirsiniz.',
      });
    }
    deps.log?.({ event: 'mailbox_connect_failed', orgId: user.orgId, error: loggableError(error) });
    throw error;
  }
}

/**
 * DELETE /ayarlar/posta - disconnect.
 *
 * Reachable by a firm whose subscription has lapsed: withdrawing our standing
 * permission to send as them outlives the subscription, and a firm that has
 * stopped paying is exactly the one most likely to want it.
 *
 * Complete on our side, unlike the OAuth arrangement it replaced. The password
 * is dropped from the row by a trigger in the same statement, so there is no
 * second switch at a provider to explain.
 */
export async function deleteMailbox(
  deps: MailboxDeps,
  authorization: string | undefined,
): Promise<HttpResponse> {
  const user = await authenticate(deps, authorization, { allowLapsed: true });
  requireRole(user, MAILBOX_ADMIN_ROLES, 'posta kutusu bağlantısını kesme');

  const { revoked } = await revokeMailbox(deps.db, user.orgId, user.userId);
  deps.log?.({ event: 'mailbox_disconnected', orgId: user.orgId, revoked });

  return json(200, {
    kesildi: revoked,
    notTr: revoked
      ? 'Bağlantı kesildi ve saklanan şifre silindi. Kuyrukta bekleyen gönderim varsa yapılmaz.'
      : 'Bağlı bir posta kutusu bulunamadı.',
  });
}
