import nodemailer, { type Transporter } from 'nodemailer';
import { buildMimeMessage, type OutboundEmail } from './message.js';
import { EmailSendError, type EmailSender, type SendResult } from './sender.js';

/**
 * Our own outbound mail, over SMTP.
 *
 * Distinct from the Gmail sender in what it is for. That one sends *client*
 * email from the firm's own mailbox, because a regulatory alert from
 * `avukat@buro.av.tr` is advice from their lawyer. This one sends *our* mail to
 * the firm - "three drafts are waiting" - and must come from us.
 *
 * SMTP rather than a provider's HTTP API, and the reason is KVKK rather than
 * taste: personal data has to be able to move to Turkey (CLAUDE.md,
 * portability), and SMTP is the one interface every provider speaks, including
 * a Turkish one. Changing provider becomes a connection string rather than a
 * rewrite, and the sub-processor inventory the compliance programme requires
 * (§3.6) has one entry to update instead of a dependency to replace.
 */

export interface SmtpOptions {
  /** `smtps://user:pass@host:465`. Held in the environment, never in the database. */
  url: string;
  /** The address the firm sees. Must be on a domain we control and have SPF/DKIM for. */
  from: { address: string; name: string };
  /** Injected in tests so nothing here opens a socket. */
  transport?: Pick<Transporter, 'sendMail'>;
  now?: () => Date;
}

/**
 * The real connection, for a caller that has to check it or close it: the
 * setup command verifies the login before sending anything, and a one-off
 * process must close the pool or it never exits.
 */
export function createSmtpTransport(url: string): Transporter {
  return nodemailer.createTransport(transportOptions(url));
}

export function createSmtpSender(options: SmtpOptions): EmailSender {
  const transport = options.transport ?? createSmtpTransport(options.url);

  const now = options.now ?? (() => new Date());

  return {
    provider: 'gmail', // The transport, not the mailbox. See EmailProvider.
    async send(email: OutboundEmail): Promise<SendResult> {
      // The same MIME builder the client digest uses, so the header encoding
      // that keeps Turkish subject lines readable - and the injection guard that
      // keeps a newline from becoming a Bcc - apply here too.
      const raw = buildMimeMessage({ ...email, from: options.from }, { now: now() });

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
 * The connection string, spelled out.
 *
 * `createTransport(url, options)` reads its second argument as message defaults
 * rather than transport settings, so the timeouts below have to be set in the
 * object form - and a transport with no timeouts is one a hung SMTP conversation
 * holds for as long as the operating system allows.
 *
 * Exported so a deployment can be checked without opening a socket: a wrong
 * port or a missing `smtps:` is the sort of thing that only shows up as mail
 * silently not arriving.
 */
export function transportOptions(url: string): {
  host: string;
  port: number;
  secure: boolean;
  requireTLS: boolean;
  auth?: { user: string; pass: string };
  connectionTimeout: number;
  greetingTimeout: number;
  socketTimeout: number;
  pool: boolean;
  maxConnections: number;
} {
  const parsed = new URL(url);
  const secure = parsed.protocol === 'smtps:';

  return {
    host: parsed.hostname,
    // 465 is implicit TLS, 587 is STARTTLS. Guessing wrong means either a
    // handshake that never completes or credentials sent in the clear.
    port: Number(parsed.port) || (secure ? 465 : 587),
    secure,
    // STARTTLS is otherwise opportunistic: a server - or anything between us
    // and it - that simply does not offer it gets the login in the clear. Only
    // a server on this machine (a test's) is spared.
    requireTLS: !secure && !['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname),
    ...(parsed.username
      ? {
          auth: {
            user: decodeURIComponent(parsed.username),
            pass: decodeURIComponent(parsed.password),
          },
        }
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

/** Bad credentials need a person, not another attempt. */
function isAuthFailure(error: unknown): boolean {
  const code = (error as { responseCode?: number })?.responseCode;
  return code === 535 || code === 530 || (error as { code?: string })?.code === 'EAUTH';
}

/**
 * What is wrong with a connection string before any socket is opened.
 *
 * Every one of these is a setting that does not fail loudly: the wrong port
 * hangs until the timeout, a From the account does not own is quietly rewritten
 * by Gmail, and a link to localhost reaches the lawyer as a dead link.
 */
export function smtpSettingsWarnings(input: {
  url: string;
  fromAddress: string;
  publicBaseUrl: string;
}): string[] {
  const warnings: string[] = [];
  let parsed: URL;
  try {
    parsed = new URL(input.url);
  } catch {
    return ['SMTP_URL okunamadı. Biçim: smtps://kullanici:sifre@sunucu:465'];
  }

  if (parsed.protocol !== 'smtp:' && parsed.protocol !== 'smtps:') {
    warnings.push(`SMTP_URL "${parsed.protocol}//" ile başlıyor; smtps:// (465) ya da smtp:// (587) olmalı.`);
  }
  const options = transportOptions(input.url);
  if (options.port === 465 && !options.secure) {
    warnings.push('Port 465 doğrudan TLS ister: adres smtp:// değil smtps:// ile başlamalı.');
  }
  if (options.port === 587 && options.secure) {
    warnings.push('Port 587 STARTTLS kullanır: adres smtps:// değil smtp:// ile başlamalı.');
  }

  const user = options.auth?.user ?? '';
  if (/\s/.test(options.auth?.pass ?? '')) {
    warnings.push('Şifrede boşluk var. Google uygulama şifresini dörtlü gruplar hâlinde gösterir; boşlukları silip yazın.');
  }

  const gmail = /(^|\.)gmail\.com$/i.test(options.host) || /(^|\.)googlemail\.com$/i.test(options.host);
  if (gmail && options.host !== 'smtp-relay.gmail.com' && user && user.toLowerCase() !== input.fromAddress.toLowerCase()) {
    warnings.push(
      `Gönderen (${input.fromAddress}) oturum açan hesaptan (${user}) farklı. Gmail, hesapta "farklı adresten gönder" ` +
        'olarak tanımlı değilse gönderen adresini sessizce oturum açan hesapla değiştirir.',
    );
  }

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
  if (/certificate|self.signed|UNABLE_TO_VERIFY/i.test(message)) {
    return 'Sunucunun TLS sertifikası doğrulanamadı. Komut --use-system-ca ile çalıştırılmalı; sorun sürerse sağlayıcıya bakın.';
  }
  if (typeof responseCode === 'number' && responseCode >= 500) {
    return `Sunucu iletiyi kalıcı olarak reddetti (${responseCode}). Ayrıntı: ${message}`;
  }
  return `Gönderim başarısız: ${message}`;
}
