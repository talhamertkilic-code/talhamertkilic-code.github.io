import { describe, expect, it } from 'vitest';
import {
  buildMimeMessage,
  encodeHeaderValue,
  formatAddress,
  sanitiseHeaderValue,
  toBase64Url,
  type OutboundEmail,
} from './message.js';

const base: OutboundEmail = {
  from: { address: 'avukat@buro.av.tr', name: 'Buro Hukuk' },
  to: { address: 'muvekkil@example.com', name: 'Ayşe Yılmaz' },
  subject: 'Ödeme Hizmetleri Yönetmeliğinde değişiklik',
  textBody: 'Bugünkü Resmî Gazete’de yayımlandı.',
  htmlBody: '<p>Bugünkü Resmî Gazete’de yayımlandı.</p>',
  unsubscribeUrl: 'https://mevzudar.example/abonelik/tok123',
  unsubscribeMailto: 'mailto:cikis@mevzudar.example?subject=tok123',
};

function build(over: Partial<OutboundEmail> = {}): string {
  return buildMimeMessage({ ...base, ...over }, { now: new Date('2026-09-08T09:00:00Z'), messageIdSeed: 'fixed' });
}

/** Decode a base64 MIME part back to text, so the test reads what a client reads. */
function decodePart(message: string, contentType: string): string {
  const section = message.split(`Content-Type: ${contentType}`)[1] ?? '';
  const body = section.split('\r\n\r\n')[1]?.split('\r\n--')[0] ?? '';
  return Buffer.from(body.replace(/\r\n/g, ''), 'base64').toString('utf8');
}

/** Decode an RFC 2047 encoded-word run back to the string it stands for. */
function decodeHeader(value: string): string {
  return value
    .replace(/\r\n /g, '')
    .replace(/=\?UTF-8\?B\?([^?]*)\?=/g, (_, b64: string) =>
      Buffer.from(b64, 'base64').toString('utf8'),
    );
}

describe('header injection', () => {
  /**
   * The subject is text a lawyer edited, so it is untrusted at the one place
   * where untrusted input is most dangerous: a newline in a header value starts
   * a new header, and a new header can be a Bcc.
   */
  it('never lets a newline in the subject become a second header', () => {
    const message = build({ subject: 'Normal konu\r\nBcc: sizsiniz@example.com' });
    expect(message).not.toMatch(/^Bcc:/m);
    expect(decodeHeader(message)).toContain('Normal konu Bcc: sizsiniz@example.com');
  });

  it('strips newlines from a display name too', () => {
    expect(formatAddress({ address: 'a@b.com', name: 'Ad\nBcc: x@y.com' })).not.toContain('\n');
  });

  it('collapses a bare carriage return', () => {
    expect(sanitiseHeaderValue('a\rb')).toBe('a b');
  });
});

describe('Turkish subject lines', () => {
  /**
   * Half the mail clients a law firm's clients use render a raw UTF-8 header as
   * mojibake, and "your lawyer told you first" does not survive arriving as
   * "Ã–deme Hizmetleri".
   */
  it('encodes a non-ASCII subject and it decodes back unchanged', () => {
    const message = build();
    expect(message).toContain('=?UTF-8?B?');
    expect(decodeHeader(message)).toContain('Ödeme Hizmetleri Yönetmeliğinde değişiklik');
  });

  it('leaves an ASCII subject alone rather than encoding it needlessly', () => {
    expect(encodeHeaderValue('Weekly update')).toBe('Weekly update');
  });

  /**
   * Splitting the base64 rather than the characters would cut a multi-byte
   * character in half, which is how "Yönetmelik" becomes "Y?netmelik" - the
   * exact failure the encoding is there to prevent.
   */
  it('splits a long Turkish subject without breaking a character in half', () => {
    const long = 'Ödeme ve Elektronik Para Kuruluşlarının Bilgi Sistemleri Yönetmeliğinde Değişiklik Yapılmasına Dair Yönetmelik';
    const encoded = encodeHeaderValue(long);

    expect(encoded).toContain('\r\n ');
    for (const line of encoded.split('\r\n')) {
      expect(line.trim().length).toBeLessThanOrEqual(75);
    }
    expect(decodeHeader(encoded)).toBe(long);
  });

  it('encodes a Turkish display name', () => {
    const formatted = formatAddress({ address: 'a@b.com', name: 'Ayşe Yılmaz' });
    expect(decodeHeader(formatted)).toBe('Ayşe Yılmaz <a@b.com>');
  });

  it('quotes an ASCII name that contains a comma, which would otherwise split the header', () => {
    expect(formatAddress({ address: 'a@b.com', name: 'Yilmaz, Ayse' })).toBe(
      '"Yilmaz, Ayse" <a@b.com>',
    );
  });
});

describe('one-click unsubscribe', () => {
  /**
   * Turkish electronic-commerce law requires a working opt-out on every
   * commercial message, and Gmail and Yahoo have required one-click for bulk
   * senders since 2024. Without the -Post header the client renders a link
   * instead of a button, and the reader reaches for the spam button - which
   * costs the firm's own domain reputation, since the mail left their mailbox.
   */
  it('carries both the URL and the mailto', () => {
    const message = build();
    expect(message).toContain(
      'List-Unsubscribe: <https://mevzudar.example/abonelik/tok123>, <mailto:cikis@mevzudar.example?subject=tok123>',
    );
  });

  it('declares one-click, not just a link', () => {
    expect(build()).toContain('List-Unsubscribe-Post: List-Unsubscribe=One-Click');
  });

  it('does not declare one-click for a URL that is only a settings page', () => {
    // Gmail's button would say "unsubscribed" and nothing would change.
    const message = build({ oneClickUnsubscribe: false });
    expect(message).toContain('List-Unsubscribe: <https://mevzudar.example/abonelik/tok123>');
    expect(message).not.toContain('List-Unsubscribe-Post');
  });

  it('works with the URL alone', () => {
    const message = build({ unsubscribeMailto: undefined });
    expect(message).toContain('List-Unsubscribe: <https://mevzudar.example/abonelik/tok123>');
  });
});

describe('the message body', () => {
  it('sends both a text and an HTML part', () => {
    const message = build();
    expect(message).toContain('Content-Type: multipart/alternative;');
    expect(decodePart(message, 'text/plain')).toBe('Bugünkü Resmî Gazete’de yayımlandı.');
    expect(decodePart(message, 'text/html')).toBe('<p>Bugünkü Resmî Gazete’de yayımlandı.</p>');
  });

  it('wraps base64 at the 76 characters the transfer encoding allows', () => {
    const message = build({ textBody: 'ş'.repeat(500) });
    const part = message.split('Content-Type: text/plain')[1]?.split('\r\n\r\n')[1] ?? '';
    for (const line of part.split('\r\n--')[0]?.split('\r\n') ?? []) {
      expect(line.length).toBeLessThanOrEqual(76);
    }
  });

  it('separates every line with CRLF, as the protocol requires', () => {
    expect(build().split('\n').every((line) => line === '' || line.endsWith('\r'))).toBe(true);
  });

  it('says plainly that it is bulk rather than hiding it', () => {
    expect(build()).toContain('Precedence: bulk');
  });

  it('round-trips through the base64url form Gmail takes', () => {
    const message = build();
    expect(Buffer.from(toBase64Url(message), 'base64url').toString('utf8')).toBe(message);
  });

  it('is deterministic when the clock and the seed are fixed', () => {
    expect(build()).toBe(build());
  });
});
