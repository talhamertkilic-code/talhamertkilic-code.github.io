import nodemailer, { type Transporter } from 'nodemailer';
import { buildMimeMessage, type OutboundEmail } from './message.js';
import { EmailSendError, type EmailSender, type SendResult } from './sender.js';

/**
 * Everything this system sends, over SMTP.
 *
 * Two callers, and the distinction is worth keeping in mind because the
 * credentials come from different places and must never be confused.
 *
 *   Our own mail to the firm - "three drafts are waiting" - leaves *our*
 *   mailbox, and the connection string is in the environment (`SMTP_URL`).
 *
 *   The firm's mail to its clients leaves *the firm's* mailbox, and the
 *   connection is in `email_accounts`, with the password sealed against the org
 *   id. A regulatory alert from `avukat@buro.av.tr` is advice from their lawyer;
 *   the same text from a SaaS domain is marketing.
 *
 * SMTP rather than a provider's HTTP API, and the reason is KVKK rather than
 * taste: personal data has to be able to move to Turkey (CLAUDE.md,
 * portability), and SMTP is the one interface every provider speaks, including
 * a Turkish one. It is also the only one a firm hosting its own mail can offer,
 * which is what replaced the Gmail and Microsoft Graph adapters on 2026-09-25.
 */

/**
 * A mailbox, as the panel collects it and the database stores it.
 *
 * Matches the columns on `email_accounts`, so the worker can hand a row straight
 * to `createSmtpSender` with the password already unsealed.
 */
export interface SmtpSettings {
  host: string;
  port: number;
  /** `tls` = implicit TLS (465); `starttls` = upgraded before AUTH (587). */
  security: SmtpSecurity;
  username: string;
  password: string;
  /**
   * Connect even though the server's certificate cannot be verified.
   *
   * For the firm that runs its own mail, which on Turkish shared hosting very
   * often means a box presenting the *provider's* certificate rather than the
   * firm's own. The connection stays encrypted; what is given up is the proof
   * that the server is the one named, which matters to somebody who can already
   * intercept traffic between our host and theirs.
   *
   * Never set by default and never offered until a verification has actually
   * failed on a certificate (see `isCertificateProblem`).
   */
  allowInvalidCert?: boolean;
}

export type SmtpSecurity = 'tls' | 'starttls';

export interface SmtpOptions {
  /** `smtps://user:pass@host:465`. Our own mail; held in the environment. */
  url?: string;
  /** The firm's mailbox, unsealed. Exactly one of `url` and `settings` is given. */
  settings?: SmtpSettings;
  /** The address the recipient sees. For the firm's mail, the firm's own address. */
  from: { address: string; name?: string | undefined };
  /** Injected in tests so nothing here opens a socket. */
  transport?: Pick<Transporter, 'sendMail'>;
  now?: () => Date;
}

/**
 * The real connection, for a caller that has to check it or close it: the
 * setup command verifies the login before sending anything, and a one-off
 * process must close the pool or it never exits.
 */
export function createSmtpTransport(connection: string | SmtpSettings): Transporter {
  return nodemailer.createTransport(transportOptions(connection));
}

export function createSmtpSender(options: SmtpOptions): EmailSender {
  const connection = options.url ?? options.settings;
  if (!options.transport && !connection) {
    throw new Error('createSmtpSender needs a url or settings');
  }
  const transport = options.transport ?? createSmtpTransport(connection as string | SmtpSettings);

  const now = options.now ?? (() => new Date());

  return {
    async send(email: OutboundEmail): Promise<SendResult> {
      // The same MIME builder the client digest uses, so the header encoding
      // that keeps Turkish subject lines readable - and the injection guard that
      // keeps a newline from becoming a Bcc - apply here too.
      const raw = buildMimeMessage(
        { ...email, from: { address: options.from.address, ...(options.from.name ? { name: options.from.name } : {}) } },
        { now: now() },
      );

      // Nodemailer does not read the headers of a raw message: left to itself it
      // invents a Message-ID for its reply that appears nowhere in the message
      // we sent, so the id we reported could not be found in any mailbox.
      const messageId = /^Message-ID: (<[^>\r\n]+>)/m.exec(raw)?.[1];

      try {
        const result = await transport.sendMail({
          envelope: { from: options.from.address, to: [email.to.address] },
          raw,
          ...(messageId ? { messageId } : {}),
        });

        const id = messageId ?? (result as { messageId?: string }).messageId;
        if (!id) {
          // Accepted but unidentifiable. Not retried: a retry would deliver a
          // second copy, and a duplicate is what the recipient notices.
          throw new EmailSendError('SMTP accepted the message but returned no id.', false);
        }
        return { providerMessageId: id };
      } catch (error) {
        if (error instanceof EmailSendError) throw error;
        throw new EmailSendError(
          `SMTP send failed: ${error instanceof Error ? error.message : String(error)}`,
          isRetryable(error),
          undefined,
          isAuthFailure(error),
        );
      }
    },
  };
}

/**
 * The connection, spelled out.
 *
 * `createTransport(url, options)` reads its second argument as message defaults
 * rather than transport settings, so the timeouts below have to be set in the
 * object form - and a transport with no timeouts is one a hung SMTP conversation
 * holds for as long as the operating system allows.
 *
 * Takes either form because the two callers store the connection differently:
 * ours is a URL in the environment, the firm's is five columns in a row. Both
 * end at the same object, so there is one place where TLS is decided.
 *
 * Exported so a deployment can be checked without opening a socket: a wrong
 * port or a missing `smtps:` is the sort of thing that only shows up as mail
 * silently not arriving.
 */
export function transportOptions(connection: string | SmtpSettings): {
  host: string;
  port: number;
  secure: boolean;
  requireTLS: boolean;
  tls?: { rejectUnauthorized: boolean };
  auth?: { user: string; pass: string };
  connectionTimeout: number;
  greetingTimeout: number;
  socketTimeout: number;
  pool: boolean;
  maxConnections: number;
} {
  const parsed = typeof connection === 'string' ? fromUrl(connection) : connection;
  const secure = parsed.security === 'tls';

  return {
    host: parsed.host,
    port: parsed.port,
    secure,
    // STARTTLS is otherwise opportunistic: a server - or anything between us
    // and it - that simply does not offer it gets the login in the clear. Only
    // a server on this machine (a test's) is spared.
    requireTLS: !secure && !LOCAL_HOSTS.includes(parsed.host),
    // Encryption either way; verification only when the firm has not said
    // otherwise. `rejectUnauthorized` is the whole of that distinction, and it
    // is set from a column rather than from an environment variable so that one
    // firm's decision cannot become everybody's.
    ...(parsed.allowInvalidCert ? { tls: { rejectUnauthorized: false } } : {}),
    ...(parsed.username
      ? { auth: { user: parsed.username, pass: parsed.password } }
      : {}),
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
    // One connection reused across a batch: opening a session per message is
    // what makes a provider start treating a sender as suspicious.
    pool: true,
    maxConnections: 2,
  };
}

const LOCAL_HOSTS = ['127.0.0.1', 'localhost', '[::1]', '::1'];

/**
 * `smtps://user:pass@host:465` as settings.
 *
 * 465 is implicit TLS, 587 is STARTTLS. Guessing wrong means either a handshake
 * that never completes or credentials sent in the clear, so the scheme decides
 * and the port only supplies a default.
 */
function fromUrl(url: string): SmtpSettings {
  const parsed = new URL(url);
  const secure = parsed.protocol === 'smtps:';
  return {
    host: parsed.hostname,
    port: Number(parsed.port) || (secure ? 465 : 587),
    security: secure ? 'tls' : 'starttls',
    username: decodeURIComponent(parsed.username),
    password: decodeURIComponent(parsed.password),
  };
}

/**
 * Open the connection, log in, and hang up without sending anything.
 *
 * What the panel's "test the connection" button calls, and what the mailbox
 * route calls before it stores anything. A mailbox saved without this check is
 * one whose first failure arrives hours later, in the worker, after a lawyer has
 * approved a letter - and at that point the firm has no idea which of the five
 * fields is wrong.
 *
 * `verify` performs EHLO and AUTH and stops there: nothing is delivered, and no
 * message the firm did not ask for exists anywhere.
 */
export async function verifySmtpConnection(
  connection: string | SmtpSettings,
): Promise<
  { ok: true } | { ok: false; problemTr: string; certificate: boolean; problem: SmtpFailureKind }
> {
  const transport = createSmtpTransport(connection);
  try {
    await transport.verify();
    return { ok: true };
  } catch (error) {
    // `certificate` is what lets the panel offer the one checkbox that unlocks
    // a firm's own server - and offer it only here, after a real failure, never
    // as a setting somebody can tick in advance.
    return {
      ok: false,
      problemTr: describeSmtpFailure(error),
      certificate: isCertificateProblem(error),
      problem: classifySmtpFailure(error),
    };
  } finally {
    // A pooled transport keeps the process alive until it is closed, and this
    // one exists for a single round trip.
    transport.close();
  }
}

/**
 * A 4xx SMTP reply is the server saying "not now"; a 5xx is "not ever".
 *
 * Retrying a permanent rejection is how a sender's reputation degrades: the
 * provider sees the same refused message arriving again and again and starts
 * treating everything from that domain the same way.
 */
function isRetryable(error: unknown): boolean {
  const code = (error as { responseCode?: number })?.responseCode;
  if (typeof code === 'number') return code >= 400 && code < 500;

  // No reply at all: a timeout or a dropped connection, which is transient.
  const name = (error as { code?: string })?.code ?? '';
  return ['ETIMEDOUT', 'ECONNRESET', 'ECONNREFUSED', 'ESOCKET', 'EDNS'].includes(name);
}

/**
 * Whether the connection failed on the certificate rather than on anything else.
 *
 * The two shapes that matter are a chain Node cannot build (`self-signed`,
 * `UNABLE_TO_VERIFY_LEAF_SIGNATURE`) and a name that does not match the one we
 * asked for - which is the ordinary case on shared hosting, where
 * `mail.buro.av.tr` is answered by `srv42.hostingfirmasi.com`.
 */
export function isCertificateProblem(error: unknown): boolean {
  const code = (error as { code?: string })?.code ?? '';
  const message = error instanceof Error ? error.message : String(error);
  return (
    /^(DEPTH_ZERO_SELF_SIGNED_CERT|SELF_SIGNED_CERT_IN_CHAIN|UNABLE_TO_VERIFY_LEAF_SIGNATURE|ERR_TLS_CERT_ALTNAME_INVALID|CERT_HAS_EXPIRED)$/.test(code) ||
    /certificate|altnames|self.signed|UNABLE_TO_VERIFY/i.test(message)
  );
}

/** Bad credentials need a person, not another attempt. */
function isAuthFailure(error: unknown): boolean {
  const code = (error as { responseCode?: number })?.responseCode;
  return code === 535 || code === 530 || (error as { code?: string })?.code === 'EAUTH';
}

/**
 * What is wrong with a mailbox before any socket is opened.
 *
 * Every one of these is a setting that does not fail loudly. The wrong port
 * hangs until the timeout; a From the account does not own is quietly rewritten
 * by Gmail, so the firm's client receives a letter from a stranger's address and
 * nobody sees an error at all. Warnings rather than refusals: a firm's own
 * server may legitimately do any of it, and refusing to save a connection we
 * merely disapprove of would be us guessing about their infrastructure.
 */
export function mailboxWarnings(input: {
  settings: SmtpSettings;
  /** The address the recipient will see. Usually, but not always, the login. */
  fromAddress: string;
  /**
   * Where the reader will go to fix it.
   *
   * `form` is the panel, where encryption is a radio button; `url` is a `.env`
   * file, where it is the scheme. Telling somebody editing `SMTP_URL` to
   * "choose TLS (465)" names a control they are not looking at.
   */
  wording?: 'form' | 'url';
}): string[] {
  const warnings: string[] = [];
  const { settings } = input;
  const host = settings.host.toLowerCase();
  const user = settings.username;
  const asUrl = input.wording === 'url';

  if (settings.port === 465 && settings.security !== 'tls') {
    warnings.push(
      asUrl
        ? 'Port 465 doğrudan TLS ister: adres smtp:// değil smtps:// ile başlamalı.'
        : 'Port 465 doğrudan TLS ister: şifreleme türünü "TLS (465)" seçin.',
    );
  }
  if (settings.port === 587 && settings.security !== 'starttls') {
    warnings.push(
      asUrl
        ? 'Port 587 STARTTLS kullanır: adres smtps:// değil smtp:// ile başlamalı.'
        : 'Port 587 STARTTLS kullanır: şifreleme türünü "STARTTLS (587)" seçin.',
    );
  }
  if (/\s/.test(settings.password)) {
    warnings.push(
      'Şifrede boşluk var. Google ve Microsoft uygulama şifrelerini dörtlü gruplar hâlinde ' +
        'gösterir; boşlukları silip yazın.',
    );
  }

  const gmail = /(^|\.)gmail\.com$/.test(host) || /(^|\.)googlemail\.com$/.test(host);
  const microsoft = /(^|\.)office365\.com$/.test(host) || /(^|\.)outlook\.com$/.test(host);

  if (
    (gmail || microsoft) &&
    host !== 'smtp-relay.gmail.com' &&
    user &&
    user.toLowerCase() !== input.fromAddress.toLowerCase()
  ) {
    warnings.push(
      `Gönderen (${input.fromAddress}) oturum açan hesaptan (${user}) farklı. ` +
        (gmail
          ? 'Gmail, hesapta "farklı adresten gönder" olarak tanımlı değilse gönderen adresini ' +
            'sessizce oturum açan hesapla değiştirir.'
          : 'Microsoft 365, posta kutusunda "Farklı gönder" (Send As) yetkisi verilmemişse iletiyi reddeder.'),
    );
  }

  return warnings;
}

/**
 * The same, for our own notification connection string.
 *
 * One extra check that only applies to us: the links in a notification point at
 * `PUBLIC_BASE_URL`, and a localhost one reaches the lawyer as a dead link.
 */
export function smtpSettingsWarnings(input: {
  url: string;
  fromAddress: string;
  publicBaseUrl: string;
}): string[] {
  let settings: SmtpSettings;
  try {
    const parsed = new URL(input.url);
    if (parsed.protocol !== 'smtp:' && parsed.protocol !== 'smtps:') {
      return [`SMTP_URL "${parsed.protocol}//" ile başlıyor; smtps:// (465) ya da smtp:// (587) olmalı.`];
    }
    settings = fromUrl(input.url);
  } catch {
    return ['SMTP_URL okunamadı. Biçim: smtps://kullanici:sifre@sunucu:465'];
  }

  const warnings = mailboxWarnings({ settings, fromAddress: input.fromAddress, wording: 'url' });

  try {
    const base = new URL(input.publicBaseUrl);
    if (['localhost', '127.0.0.1', '::1'].includes(base.hostname)) {
      warnings.push(
        `PUBLIC_BASE_URL ${input.publicBaseUrl}: e-postadaki "panele git" ve "bildirim ayarları" bağlantıları ` +
          'yalnızca bu bilgisayarda açılır. Canlıda alan adı yazılmalı.',
      );
    }
  } catch {
    warnings.push('PUBLIC_BASE_URL okunamadı: e-postadaki bağlantılar bozuk çıkar.');
  }

  return warnings;
}

/**
 * Which setting a failed connection points at, as a word a screen can switch on.
 *
 * `describeSmtpFailure` speaks to whoever edits `SMTP_URL`, so it talks about
 * `smtps://`. The panel's reader is a lawyer who has never seen that string and
 * needs a different sentence for the same cause - and a sentence that differs by
 * provider, because "the password was refused" means "you need an app password"
 * at Google and "the mailbox password is wrong" at a hosting firm. So the route
 * passes the cause through and the screen chooses the words.
 *
 * Same order of tests as `describeSmtpFailure`: a certificate error on port 465
 * can also mention a timeout, and the more specific answer wins.
 */
export type SmtpFailureKind =
  | 'auth'
  | 'host_not_found'
  | 'unreachable'
  | 'tls_mismatch'
  | 'certificate'
  | 'rejected'
  | 'other';

export function classifySmtpFailure(error: unknown): SmtpFailureKind {
  const code = (error as { code?: string })?.code ?? '';
  const responseCode = (error as { responseCode?: number })?.responseCode;
  const message = error instanceof Error ? error.message : String(error);

  if (isAuthFailure(error)) return 'auth';
  if (code === 'EDNS' || /ENOTFOUND|EAI_AGAIN/.test(message)) return 'host_not_found';
  if (code === 'ETIMEDOUT' || code === 'ECONNREFUSED' || /timeout/i.test(message)) return 'unreachable';
  if (/wrong version number|ssl3_get_record|unknown protocol/i.test(message)) return 'tls_mismatch';
  if (isCertificateProblem(error)) return 'certificate';
  if (typeof responseCode === 'number' && responseCode >= 500) return 'rejected';
  return 'other';
}

/**
 * A failed connection, said in the terms of the thing to go and fix.
 *
 * Nodemailer's own messages name the protocol step ("Invalid login: 535-5.7.8")
 * and not the setting behind it; the person reading this is standing in front
 * of an admin console, not an SMTP transcript.
 */
export function describeSmtpFailure(error: unknown): string {
  const code = (error as { code?: string })?.code ?? '';
  const responseCode = (error as { responseCode?: number })?.responseCode;
  const message = error instanceof Error ? error.message : String(error);

  if (isAuthFailure(error)) {
    return (
      'Sunucu kullanıcı adını ya da şifreyi kabul etmedi. Google Workspace için: kullanıcı adı tam adres ' +
      '(ör. bildirim@mevzudar.com), şifre hesabın kendi şifresi değil 16 harfli uygulama şifresi olmalı; ' +
      'uygulama şifresi yalnızca 2 adımlı doğrulama açık hesapta oluşturulabilir.'
    );
  }
  if (code === 'EDNS' || /ENOTFOUND|EAI_AGAIN/.test(message)) {
    return 'Sunucu adı bulunamadı. SMTP_URL içindeki sunucu adını kontrol edin (Google Workspace: smtp.gmail.com).';
  }
  if (code === 'ETIMEDOUT' || code === 'ECONNREFUSED' || /timeout/i.test(message)) {
    return (
      'Sunucuya bağlanılamadı ya da cevap gelmedi. Port yanlış olabilir (465 → smtps://, 587 → smtp://) ' +
      'ya da bu ağ giden SMTP bağlantısını engelliyor olabilir.'
    );
  }
  if (/wrong version number|ssl3_get_record|unknown protocol/i.test(message)) {
    return 'Şifreleme türü porta uymuyor: 465 için smtps://, 587 için smtp:// kullanın.';
  }
  if (isCertificateProblem(error)) {
    return (
      'Sunucunun TLS sertifikası doğrulanamadı. Kendi sunucunuzu ya da paylaşımlı hosting ' +
      'kullanıyorsanız bu beklenen bir durumdur: sunucu çoğu zaman hosting firmasının adına ' +
      'düzenlenmiş bir sertifika sunar. Bağlantı yine şifrelidir; doğrulanamayan tek şey ' +
      'karşı tarafın kimliğidir. Devam etmek isterseniz aşağıdaki kutuyu işaretleyin.'
    );
  }
  if (typeof responseCode === 'number' && responseCode >= 500) {
    return `Sunucu iletiyi kalıcı olarak reddetti (${responseCode}). Ayrıntı: ${message}`;
  }
  return `Gönderim başarısız: ${message}`;
}
