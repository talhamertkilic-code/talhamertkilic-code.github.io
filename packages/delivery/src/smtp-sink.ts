import { createServer, type Socket } from 'node:net';

/**
 * An SMTP server that keeps what it is sent, for tests.
 *
 * The notification path had only ever met a fake `sendMail`: the real client
 * - its login, its pooling, the way it treats a raw message - had never spoken
 * to anything. This speaks just enough of the protocol for that client to do
 * everything it does against a provider, on 127.0.0.1, so a test exercises the
 * whole conversation and nothing leaves the machine (test rules: no live
 * requests).
 *
 * Lives in the package for the reason `createRecordingSender` does: every test
 * that touches our own mail needs it.
 */

export interface SinkMessage {
  from: string;
  to: string[];
  /** The login the client presented, decoded. Null when it presented none. */
  auth: { user: string; pass: string } | null;
  /** Exactly what arrived after DATA, dot-unstuffed. */
  data: string;
}

export interface SmtpSink {
  readonly port: number;
  readonly messages: SinkMessage[];
  /** `smtp://user:pass@127.0.0.1:port`, credentials encoded as a real `.env` would carry them. */
  url(credentials?: { user: string; pass: string }): string;
  /** Answer RCPT with this reply instead of accepting, e.g. `'450 4.2.1 try later'`. */
  refuseRecipients(reply: string | null): void;
  close(): Promise<void>;
}

export async function startSmtpSink(
  options: {
    credentials?: { user: string; pass: string };
    /**
     * A fixed port, for a browser run through the panel - whose port list is
     * the four a mail server listens on. Tests leave it out and get a free one.
     */
    port?: number;
  } = {},
): Promise<SmtpSink> {
  const messages: SinkMessage[] = [];
  const sockets = new Set<Socket>();
  let recipientReply: string | null = null;

  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.setEncoding('utf8');

    let buffer = '';
    let mode: 'command' | 'data' | 'auth-login-user' | 'auth-login-pass' | 'auth-plain' = 'command';
    let auth: SinkMessage['auth'] = null;
    let pendingUser = '';
    let from = '';
    let to: string[] = [];
    let data: string[] = [];

    const reply = (line: string) => socket.write(`${line}\r\n`);
    const decode = (b64: string) => Buffer.from(b64, 'base64').toString('utf8');

    const login = (user: string, pass: string) => {
      const expected = options.credentials;
      if (expected && (expected.user !== user || expected.pass !== pass)) {
        reply('535 5.7.8 Username and Password not accepted');
        return;
      }
      auth = { user, pass };
      reply('235 2.7.0 Accepted');
    };

    const plain = (b64: string) => {
      const [, user = '', pass = ''] = decode(b64).split('\0');
      login(user, pass);
    };

    const handle = (line: string) => {
      if (mode === 'data') {
        if (line === '.') {
          messages.push({ from, to, auth, data: data.join('\r\n') });
          from = '';
          to = [];
          data = [];
          mode = 'command';
          reply('250 2.0.0 OK queued');
        } else {
          data.push(line.startsWith('..') ? line.slice(1) : line);
        }
        return;
      }
      if (mode === 'auth-login-user') {
        pendingUser = decode(line);
        mode = 'auth-login-pass';
        reply(`334 ${Buffer.from('Password:').toString('base64')}`);
        return;
      }
      if (mode === 'auth-login-pass') {
        mode = 'command';
        login(pendingUser, decode(line));
        return;
      }
      if (mode === 'auth-plain') {
        mode = 'command';
        plain(line);
        return;
      }

      const [verb = '', ...rest] = line.split(' ');
      const argument = rest.join(' ');
      switch (verb.toUpperCase()) {
        case 'EHLO':
          socket.write('250-sink.test\r\n250-AUTH PLAIN LOGIN\r\n250-8BITMIME\r\n250 SMTPUTF8\r\n');
          return;
        case 'HELO':
          return reply('250 sink.test');
        case 'AUTH': {
          const [method = '', initial] = argument.split(' ');
          if (method.toUpperCase() === 'PLAIN') {
            if (initial) return plain(initial);
            mode = 'auth-plain';
            return reply('334 ');
          }
          if (method.toUpperCase() === 'LOGIN') {
            if (initial) {
              pendingUser = decode(initial);
              mode = 'auth-login-pass';
              return reply(`334 ${Buffer.from('Password:').toString('base64')}`);
            }
            mode = 'auth-login-user';
            return reply(`334 ${Buffer.from('Username:').toString('base64')}`);
          }
          return reply('504 5.5.4 Unrecognized authentication type');
        }
        case 'MAIL':
          if (options.credentials && !auth) return reply('530 5.7.0 Authentication Required');
          from = /<([^>]*)>/.exec(argument)?.[1] ?? '';
          return reply('250 2.1.0 OK');
        case 'RCPT':
          if (recipientReply) return reply(recipientReply);
          to.push(/<([^>]*)>/.exec(argument)?.[1] ?? '');
          return reply('250 2.1.5 OK');
        case 'DATA':
          mode = 'data';
          return reply('354 Go ahead');
        case 'RSET':
          from = '';
          to = [];
          data = [];
          return reply('250 2.0.0 OK');
        case 'NOOP':
          return reply('250 2.0.0 OK');
        case 'QUIT':
          reply('221 2.0.0 closing');
          socket.end();
          return;
        default:
          return reply('502 5.5.1 Unrecognized command');
      }
    };

    socket.on('data', (chunk: string) => {
      buffer += chunk;
      let end = buffer.indexOf('\r\n');
      while (end !== -1) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        handle(line);
        end = buffer.indexOf('\r\n');
      }
    });
    socket.on('error', () => socket.destroy());

    reply('220 sink.test ESMTP');
  });

  await new Promise<void>((resolve) => server.listen(options.port ?? 0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;

  return {
    port,
    messages,
    url(credentials) {
      const login = credentials
        ? `${encodeURIComponent(credentials.user)}:${encodeURIComponent(credentials.pass)}@`
        : '';
      return `smtp://${login}127.0.0.1:${port}`;
    },
    refuseRecipients(line) {
      recipientReply = line;
    },
    async close() {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

export interface ReadMessage {
  /** Unfolded, keyed by lower-case name. Encoded words are left as sent. */
  headers: Record<string, string>;
  /** The Subject header decoded from RFC 2047, as a mail client would show it. */
  subject: string;
  text: string;
  html: string;
}

/** Decode what a sink received the way a mail client would, so a test can read it. */
export function readSinkMessage(data: string): ReadMessage {
  const [head = '', ...bodyParts] = data.split('\r\n\r\n');
  const body = bodyParts.join('\r\n\r\n');

  const headers: Record<string, string> = {};
  for (const line of head.replace(/\r\n[ \t]+/g, ' ').split('\r\n')) {
    const colon = line.indexOf(':');
    if (colon > 0) headers[line.slice(0, colon).toLowerCase()] = line.slice(colon + 1).trim();
  }

  const subject = (headers['subject'] ?? '')
    .replace(/\?=\s+=\?/g, '?==?')
    .replace(/=\?UTF-8\?B\?([^?]*)\?=/gi, (_, b64: string) => Buffer.from(b64, 'base64').toString('utf8'));

  const mark = /boundary="([^"]+)"/.exec(headers['content-type'] ?? '')?.[1];
  const parts = mark ? body.split(`--${mark}`) : [];
  const part = (type: string) => {
    const found = parts.find((p) => p.includes(`Content-Type: ${type}`));
    const encoded = found?.split('\r\n\r\n').slice(1).join('\r\n\r\n') ?? '';
    return Buffer.from(encoded.replace(/\s+/g, ''), 'base64').toString('utf8');
  };

  return { headers, subject, text: part('text/plain'), html: part('text/html') };
}
