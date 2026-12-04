import { afterEach, describe, expect, it } from 'vitest';
import { EmailSendError } from './sender.js';
import { readSinkMessage, startSmtpSink, type SmtpSink } from './smtp-sink.js';
import {
  createSmtpSender,
  createSmtpTransport,
  classifySmtpFailure,
  describeSmtpFailure,
  smtpSettingsWarnings,
} from './smtp.js';

/**
 * Our own mail, through the real SMTP client, to a server on this machine.
 *
 * Until this file the sender had only met a fake `sendMail`, so the parts that
 * only a real conversation exercises - the login with an address for a user
 * name, what the client does with a raw message, how a refusal comes back -
 * would have been tried for the first time by the first lawyer's 08:15 digest.
 */

const from = { address: 'bildirim@mevzudar.test', name: 'Mevzudar' };
const login = { user: 'bildirim@mevzudar.test', pass: 'abcdefghijklmnop' };

const email = {
  from,
  to: { address: 'avukat@buro.example' },
  subject: 'Acil: 1 mevzuat değişikliği onayınızı bekliyor — Yönetmelik, Şirket, Ğ',
  textBody: 'Merhaba,\n\nGözden geçirmek için: https://mevzudar.test/panel\n.\nNokta ile başlayan satır.',
  htmlBody: '<p>Merhaba,</p>',
  unsubscribeUrl: 'https://mevzudar.test/ayarlar/bildirimler',
};

let sink: SmtpSink | null = null;
const transports: { close(): void }[] = [];

afterEach(async () => {
  for (const t of transports.splice(0)) t.close();
  await sink?.close();
  sink = null;
});

function senderFor(url: string) {
  const transport = createSmtpTransport(url);
  transports.push(transport);
  return createSmtpSender({ url, from, transport });
}

describe('a message through the real SMTP client', () => {
  it('logs in with a full address as the user name and delivers to the one recipient', async () => {
    sink = await startSmtpSink({ credentials: login });
    await senderFor(sink.url(login)).send(email);

    expect(sink.messages).toHaveLength(1);
    const [message] = sink.messages;
    expect(message?.auth).toEqual(login);
    expect(message?.from).toBe('bildirim@mevzudar.test');
    expect(message?.to).toEqual(['avukat@buro.example']);
  });

  it('also reads an address that was not percent-encoded in the connection string', async () => {
    // How a person actually types it into .env; the URL parser takes the last @.
    sink = await startSmtpSink({ credentials: login });
    await senderFor(`smtp://${login.user}:${login.pass}@127.0.0.1:${sink.port}`).send(email);
    expect(sink.messages[0]?.auth).toEqual(login);
  });

  it('arrives with a Turkish subject a mail client can read, and the switch to turn it off', async () => {
    sink = await startSmtpSink();
    await senderFor(sink.url()).send(email);

    const read = readSinkMessage(sink.messages[0]?.data ?? '');
    expect(read.subject).toBe(email.subject);
    expect(read.headers['from']).toBe('Mevzudar <bildirim@mevzudar.test>');
    expect(read.headers['list-unsubscribe']).toBe('<https://mevzudar.test/ayarlar/bildirimler>');
    expect(read.headers['list-unsubscribe-post']).toBe('List-Unsubscribe=One-Click');
    // A body line that is a lone dot would end DATA early if it were not stuffed.
    expect(read.text).toBe(email.textBody);
  });

  it('reports the Message-ID that is actually in the message', async () => {
    // Nodemailer does not parse a raw message's headers and used to report an id
    // of its own invention, which no mailbox would ever show.
    sink = await startSmtpSink();
    const result = await senderFor(sink.url()).send(email);

    const data = sink.messages[0]?.data ?? '';
    expect(readSinkMessage(data).headers['message-id']).toBe(result.providerMessageId);
    expect(result.providerMessageId).toMatch(/^<.+@mevzudar\.test>$/);
    // Handing the id to the client must not add a second header to the message.
    expect(data.match(/^Message-ID:/gim)).toHaveLength(1);
  });

  it('treats a refused login as a person’s job, not a retry', async () => {
    sink = await startSmtpSink({ credentials: login });
    const error = await senderFor(sink.url({ user: login.user, pass: 'wrong' }))
      .send(email)
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(EmailSendError);
    expect((error as EmailSendError).retryable).toBe(false);
    expect((error as EmailSendError).needsReconnect).toBe(true);
    expect(sink.messages).toHaveLength(0);
  });

  it('retries a "not now" and not a "not ever"', async () => {
    sink = await startSmtpSink();
    sink.refuseRecipients('450 4.2.1 The user you are trying to contact is receiving mail too quickly');
    const soft = await senderFor(sink.url()).send(email).catch((e: unknown) => e);
    expect((soft as EmailSendError).retryable).toBe(true);

    sink.refuseRecipients('550 5.1.1 The email account that you tried to reach does not exist');
    const hard = await senderFor(sink.url()).send(email).catch((e: unknown) => e);
    expect((hard as EmailSendError).retryable).toBe(false);
    expect((hard as EmailSendError).needsReconnect).toBe(false);
  });
});

describe('the settings, before a socket is opened', () => {
  const ok = {
    url: 'smtps://bildirim@mevzudar.com:abcdefghijklmnop@smtp.gmail.com:465',
    fromAddress: 'bildirim@mevzudar.com',
    publicBaseUrl: 'https://mevzudar.com',
  };

  it('has nothing to say about a correct Google Workspace line', () => {
    expect(smtpSettingsWarnings(ok)).toEqual([]);
  });

  it('catches the scheme and port that do not go together', () => {
    expect(smtpSettingsWarnings({ ...ok, url: 'smtp://u:p@smtp.gmail.com:465' }).join()).toMatch(/smtps:\/\//);
    expect(smtpSettingsWarnings({ ...ok, url: 'smtps://u:p@smtp.gmail.com:587' }).join()).toMatch(/STARTTLS/);
  });

  it('catches an app password pasted with Google’s spaces in it', () => {
    const url = 'smtps://bildirim@mevzudar.com:abcd efgh ijkl mnop@smtp.gmail.com:465';
    expect(smtpSettingsWarnings({ ...ok, url }).join()).toMatch(/boşluk/);
  });

  it('says when Gmail would rewrite the sender to the account that logged in', () => {
    expect(smtpSettingsWarnings({ ...ok, fromAddress: 'noreply@mevzudar.com' }).join()).toMatch(/farklı/);
    // The relay authenticates the server, not an account: no rewrite to warn about.
    expect(
      smtpSettingsWarnings({ ...ok, url: 'smtp://smtp-relay.gmail.com:587', fromAddress: 'noreply@mevzudar.com' }),
    ).toEqual([]);
  });

  it('says when the links in the email would lead to this computer', () => {
    expect(smtpSettingsWarnings({ ...ok, publicBaseUrl: 'http://localhost:3000' }).join()).toMatch(/localhost/);
  });

  it('does not throw on a line it cannot read', () => {
    expect(smtpSettingsWarnings({ ...ok, url: 'not a url' })).toHaveLength(1);
  });
});

describe('a failure, in the terms of the setting to fix', () => {
  it('points a refused login at the app password', () => {
    expect(describeSmtpFailure(Object.assign(new Error('Invalid login'), { code: 'EAUTH', responseCode: 535 }))).toMatch(
      /uygulama şifresi/,
    );
  });

  it('points a timeout at the port', () => {
    expect(describeSmtpFailure(Object.assign(new Error('Connection timeout'), { code: 'ETIMEDOUT' }))).toMatch(/Port/);
  });

  it('points a TLS mismatch at the scheme', () => {
    expect(describeSmtpFailure(new Error('ssl3_get_record:wrong version number'))).toMatch(/smtps:\/\//);
  });
});

describe('a failure, as a cause the panel can word for a lawyer', () => {
  it('names each cause once', () => {
    expect(classifySmtpFailure(Object.assign(new Error('Invalid login'), { code: 'EAUTH', responseCode: 535 }))).toBe('auth');
    expect(classifySmtpFailure(Object.assign(new Error('getaddrinfo ENOTFOUND mail.x.tr'), { code: 'EDNS' }))).toBe(
      'host_not_found',
    );
    expect(classifySmtpFailure(Object.assign(new Error('Connection timeout'), { code: 'ETIMEDOUT' }))).toBe('unreachable');
    expect(classifySmtpFailure(new Error('ssl3_get_record:wrong version number'))).toBe('tls_mismatch');
    expect(classifySmtpFailure(Object.assign(new Error('self signed certificate'), { code: 'DEPTH_ZERO_SELF_SIGNED_CERT' }))).toBe(
      'certificate',
    );
    expect(classifySmtpFailure(Object.assign(new Error('nope'), { responseCode: 554 }))).toBe('rejected');
    expect(classifySmtpFailure(new Error('something else'))).toBe('other');
  });
});
