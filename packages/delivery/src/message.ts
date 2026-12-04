/**
 * Building the message that actually goes on the wire.
 *
 * Two things here are not incidental. Turkish subject lines are not ASCII, and a
 * header that carries them raw arrives as mojibake in about half of the mail
 * clients a law firm's clients use - which for a product whose whole promise is
 * "your lawyer told you first" is not a cosmetic failure. And the subject comes
 * from text a lawyer edited, so it is untrusted input at the point where
 * untrusted input is most dangerous: a bare newline in a header is a second
 * header, and a second header can be a Bcc.
 *
 * This module knows nothing about tenants, drafts or packages - the same rule
 * `packages/fetcher` and `packages/ai` follow.
 */

export interface EmailAddress {
  address: string;
  /** Display name. Encoded when it is not ASCII, quoted when it needs to be. */
  name?: string | undefined;
}

export interface OutboundEmail {
  from: EmailAddress;
  to: EmailAddress;
  replyTo?: EmailAddress | undefined;
  subject: string;
  /** Plain text alternative. Never optional: some clients show only this. */
  textBody: string;
  htmlBody: string;
  /**
   * One-click unsubscribe. Required by Turkish electronic-commerce law for a
   * commercial message, and by Gmail and Yahoo for bulk senders since 2024.
   */
  unsubscribeUrl: string;
  unsubscribeMailto?: string | undefined;
  /**
   * Whether a bare POST to `unsubscribeUrl` unsubscribes (RFC 8058). True unless
   * said otherwise, because the client digest's URL does exactly that. Our own
   * notifications link to a settings page behind sign-in: declaring one-click
   * there makes Gmail tell the lawyer "unsubscribed" while the mail keeps coming.
   */
  oneClickUnsubscribe?: boolean | undefined;
  /** For the Message-ID domain; falls back to the sender's own domain. */
  messageIdDomain?: string | undefined;
}

/**
 * Strip anything that would end a header line.
 *
 * A CR or LF inside a header value starts a new header, and a new header can be
 * `Bcc:`. The subject and display name both originate in text a person typed, so
 * this is the boundary where that stops being ordinary text and becomes protocol.
 */
export function sanitiseHeaderValue(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').trim();
}

const NON_ASCII = /[^\x20-\x7E]/;

/**
 * RFC 2047 encoded word, split so no line exceeds the 75-character limit.
 *
 * Split on characters rather than on encoded bytes: chopping base64 mid-sequence
 * cuts a multi-byte character in half, and "Yönetmelik" comes back as
 * "Y?netmelik" - the exact failure this encoding exists to prevent.
 */
export function encodeHeaderValue(value: string): string {
  const clean = sanitiseHeaderValue(value);
  if (!NON_ASCII.test(clean)) return clean;

  // 75 chars total for "=?UTF-8?B?" + payload + "?=" leaves 63 for base64, and
  // base64 grows 3 bytes into 4 characters, so 45 bytes per word at most.
  const maxBytesPerWord = 45;
  const words: string[] = [];
  let current = '';
  let currentBytes = 0;

  for (const char of clean) {
    const size = Buffer.byteLength(char, 'utf8');
    if (currentBytes + size > maxBytesPerWord) {
      words.push(current);
      current = '';
      currentBytes = 0;
    }
    current += char;
    currentBytes += size;
  }
  if (current !== '') words.push(current);

  return words
    .map((word) => `=?UTF-8?B?${Buffer.from(word, 'utf8').toString('base64')}?=`)
    .join('\r\n ');
}

/** `"Ad Soyad" <adres@example.com>`, with the name encoded when it needs to be. */
export function formatAddress(address: EmailAddress): string {
  const email = sanitiseHeaderValue(address.address);
  if (!address.name) return email;
  const name = encodeHeaderValue(address.name);
  // An encoded word is already an atom and must not be quoted; a plain name with
  // a comma or a dot in it must be.
  const needsQuotes = !NON_ASCII.test(address.name) && /[",.:;<>@[\]]/.test(address.name);
  return `${needsQuotes ? `"${name.replace(/"/g, '')}"` : name} <${email}>`;
}

/** Base64 body, wrapped at 76 characters as the transfer encoding requires. */
function base64Body(text: string): string {
  const encoded = Buffer.from(text, 'utf8').toString('base64');
  return (encoded.match(/.{1,76}/g) ?? ['']).join('\r\n');
}

function boundary(seed: string): string {
  return `----=_mr_${seed}`;
}

export interface BuildOptions {
  /** Injected so a test can assert on a fixed message rather than on "now". */
  now?: Date;
  /** Injected for the same reason; must be unique per message in production. */
  messageIdSeed?: string;
}

/**
 * An RFC 2822 message, ready for Gmail's `raw` field or an SMTP DATA command.
 *
 * multipart/alternative rather than HTML alone: a plain-text part is what a
 * screen reader, a smartwatch and a spam filter all read first, and a
 * legislation summary is one of the few kinds of email that genuinely reads
 * fine as text.
 */
export function buildMimeMessage(email: OutboundEmail, options: BuildOptions = {}): string {
  const now = options.now ?? new Date();
  const seed = options.messageIdSeed ?? `${now.getTime()}.${Math.random().toString(36).slice(2)}`;
  const domain =
    email.messageIdDomain ?? email.from.address.split('@')[1] ?? 'localhost';
  const mark = boundary(seed);

  const unsubscribeTargets = [
    `<${sanitiseHeaderValue(email.unsubscribeUrl)}>`,
    ...(email.unsubscribeMailto ? [`<${sanitiseHeaderValue(email.unsubscribeMailto)}>`] : []),
  ].join(', ');

  const headers = [
    `From: ${formatAddress(email.from)}`,
    `To: ${formatAddress(email.to)}`,
    ...(email.replyTo ? [`Reply-To: ${formatAddress(email.replyTo)}`] : []),
    `Subject: ${encodeHeaderValue(email.subject)}`,
    `Date: ${now.toUTCString().replace('GMT', '+0000')}`,
    `Message-ID: <${seed}@${domain}>`,
    'MIME-Version: 1.0',
    // Both headers, together: without List-Unsubscribe-Post the client shows a
    // link rather than an unsubscribe button, and the reader reaches for the
    // spam button instead - which costs the firm's own domain reputation.
    `List-Unsubscribe: ${unsubscribeTargets}`,
    ...(email.oneClickUnsubscribe === false ? [] : ['List-Unsubscribe-Post: List-Unsubscribe=One-Click']),
    // Says plainly that this is a bulk message. Hiding it is what gets a sender
    // classified as one that hides things.
    'Precedence: bulk',
    'Auto-Submitted: auto-generated',
    `Content-Type: multipart/alternative; boundary="${mark}"`,
  ];

  const body = [
    `--${mark}`,
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    base64Body(email.textBody),
    '',
    `--${mark}`,
    'Content-Type: text/html; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    base64Body(email.htmlBody),
    '',
    `--${mark}--`,
    '',
  ];

  return [...headers, '', ...body].join('\r\n');
}

/** Gmail's `users.messages.send` takes the whole message base64url-encoded. */
export function toBase64Url(message: string): string {
  return Buffer.from(message, 'utf8').toString('base64url');
}
