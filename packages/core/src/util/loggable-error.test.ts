import { describe, expect, it } from 'vitest';
import { loggableError, redactSecrets } from './loggable-error.js';

/**
 * Found 2026-09-20 while sweeping for holes: every failing query was logged
 * with `String(error)`, and drizzle puts the statement *and its parameters* in
 * the message. A duplicate client wrote an address into the log; a failed
 * unsubscribe wrote the token out of the link.
 */
describe('what a log line may say about a failure', () => {
  it('says what the database refused, and not what it was refusing', () => {
    const pg = Object.assign(new Error('duplicate key value violates unique constraint'), {
      code: '23505',
      constraint_name: 'recipients_org_email_unique',
      table_name: 'recipients',
      detail: 'Key (email)=(muvekkil@ornek.com) already exists.',
    });
    const wrapped = Object.assign(
      new Error('Failed query: insert into recipients ...\nparams: muvekkil@ornek.com,investor'),
      { name: 'DrizzleQueryError', cause: pg },
    );

    const line = loggableError(wrapped);
    expect(line).toBe('db 23505 (recipients_org_email_unique)');
    expect(line).not.toContain('muvekkil@ornek.com');
  });

  it('names the failure when the connection is the thing that failed', () => {
    // The shape postgres.js produces when the host sleeps and wakes: drizzle's
    // wrapper says only which statement was in flight, and the cause carries
    // the one word worth logging.
    const lost = Object.assign(new Error('write CONNECTION_ENDED'), { code: 'CONNECTION_ENDED' });
    const wrapped = Object.assign(new Error('Failed query: select msg_id, read_ct, enqueued_at, message'), {
      cause: lost,
    });
    expect(loggableError(wrapped)).toBe('db CONNECTION_ENDED');
    expect(loggableError(Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' }))).toBe(
      'db ECONNRESET',
    );
  });

  it('keeps an ordinary failure readable, without the address or the token in it', () => {
    expect(loggableError(new Error('SMTP refused ali@ornek.com'))).toBe('Error: SMTP refused <adres>');
    expect(loggableError(new Error('GET /takvim/ics/Zx9AbCdEfGhIjKlMnOpQrStUvWx failed'))).toContain('<gizli>');
  });

  it('takes the first line only, and stops before a log line becomes a paragraph', () => {
    expect(loggableError(new Error('bir satır\nparams: gizli@ornek.com'))).toBe('Error: bir satır');
    expect(loggableError(new Error('x'.repeat(500))).length).toBeLessThanOrEqual(200);
  });

  it('leaves a message with nothing sensitive in it alone', () => {
    expect(redactSecrets('Paketinizin müvekkil sınırına ulaşıldı (50 müvekkil).')).toBe(
      'Paketinizin müvekkil sınırına ulaşıldı (50 müvekkil).',
    );
    expect(loggableError('not an error')).toBe('error');
  });
});
