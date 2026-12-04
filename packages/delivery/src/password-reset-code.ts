import { escapeHtml, safeHref } from './digest.js';

/**
 * The email that carries a password reset code.
 *
 * A service message about the reader's own account, from us, like the other
 * lawyer notifications - and stricter than them on one point: it names nothing.
 * No login name, no firm, no client. Whoever reads this mailbox learns that a
 * code was asked for and what it is; the login name stays with the person who
 * typed it, so a code alone, in the wrong hands, opens nothing without it.
 *
 * It says what to do if the reader did not ask, because the address is the only
 * thing a stranger needs to make this mail arrive: "nothing happened, your
 * password is unchanged" is the sentence that keeps that from becoming a scare.
 */

export interface PasswordResetCodeInput {
  /** Eight digits, as generated. Shown grouped so it is copied accurately. */
  code: string;
  /** Minutes the code lives; the database decides, the mail repeats it. */
  validMinutes: number;
  /** The page the code is typed into. */
  resetUrl: string;
}

export interface RenderedPasswordResetCode {
  subjectTr: string;
  textBody: string;
  htmlBody: string;
}

/** `12345678` -> `1234 5678`. */
export function groupResetCode(code: string): string {
  return code.replace(/(\d{4})(?=\d)/g, '$1 ');
}

export function renderPasswordResetCode(input: PasswordResetCodeInput): RenderedPasswordResetCode {
  const grouped = groupResetCode(input.code);

  const textBody = [
    'Merhaba,',
    '',
    'Mevzudar şifrenizi sıfırlamak için kodunuz:',
    '',
    `    ${grouped}`,
    '',
    `Kod ${input.validMinutes} dakika geçerlidir ve yalnızca bir kez kullanılabilir.`,
    `Kodu şu sayfaya girin: ${input.resetUrl}`,
    '',
    'Bu isteği siz yapmadıysanız bu iletiyi yok sayın: şifreniz değişmedi ve',
    'kod giriş adınız olmadan işe yaramaz. Kodu kimseyle paylaşmayın; Mevzudar',
    'çalışanları da dahil hiç kimse sizden bu kodu istemez.',
    '',
    'Mevzudar',
  ].join('\n');

  const htmlBody = [
    '<div style="font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;',
    'font-size:15px;line-height:1.6;color:#1a1a1a;max-width:600px">',
    '<p>Merhaba,</p>',
    '<p>Mevzudar şifrenizi sıfırlamak için kodunuz:</p>',
    '<p style="font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:28px;',
    `letter-spacing:4px;font-weight:600;margin:18px 0">${escapeHtml(grouped)}</p>`,
    `<p>Kod ${input.validMinutes} dakika geçerlidir ve yalnızca bir kez kullanılabilir.</p>`,
    `<p><a href="${safeHref(input.resetUrl)}" style="display:inline-block;padding:10px 18px;`,
    'background:#1a1a1a;color:#fff;text-decoration:none;border-radius:4px">Şifremi sıfırla</a></p>',
    '<p style="color:#666;font-size:13px">Bu isteği siz yapmadıysanız bu iletiyi yok sayın: ',
    'şifreniz değişmedi ve kod giriş adınız olmadan işe yaramaz. Kodu kimseyle paylaşmayın; ',
    'Mevzudar çalışanları da dahil hiç kimse sizden bu kodu istemez.</p>',
    '<p>Mevzudar</p>',
    '</div>',
  ].join('');

  return {
    // The code is not in the subject: a lock-screen preview is read by whoever
    // holds the phone, and the subject is what it shows.
    subjectTr: 'Mevzudar şifre sıfırlama kodunuz',
    textBody,
    htmlBody,
  };
}
