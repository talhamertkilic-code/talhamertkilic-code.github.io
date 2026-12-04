/**
 * What a log line may say about a failure.
 *
 * `String(error)` looks harmless and is not. A query that fails arrives as a
 * drizzle error whose message is the statement *and its parameters*, so a
 * duplicate client wrote somebody's address into the log, a failed unsubscribe
 * wrote the token out of the link, and a failed delivery wrote whatever the mail
 * provider echoed back - usually the recipient. Logs live under a different
 * retention from the tables they describe, are shipped to places the database
 * never goes, and are read by more people than the database is (red line #6 is
 * about what we hold; this is about where it ends up).
 *
 * So a failure is logged as what went wrong, not as what it was working on: the
 * database's own code and the constraint that refused, or the error's name and
 * its first line. Addresses and long opaque strings are struck out afterwards as
 * a second lock, because the first one depends on knowing every error shape a
 * dependency can produce.
 */

const MAX_LENGTH = 200;

interface DatabaseFields {
  code?: string;
  constraint_name?: string;
  table_name?: string;
  routine?: string;
}

/**
 * A code is the one field of a driver error that is safe by construction: it
 * names the *kind* of failure and can hold no value from the row.
 *
 * Both shapes are accepted, and they are the two that matter on a bad night.
 * The database's own SQLSTATE is five characters (`23505`); the driver's codes
 * for losing the connection are words (`CONNECTION_ENDED`, `ECONNRESET`,
 * `CONNECT_TIMEOUT`). Measured 2026-09-21: the host slept, every queue failed
 * at once, and each line read `Error: Failed query: select msg_id ...` - which
 * is what a permission error and a syntax error also read. A log that cannot
 * tell "the database went away" from "the query is wrong" is the log you have
 * when you most need the difference.
 */
const CODE = /^[0-9A-Z][0-9A-Z_]{3,31}$/;

function databaseFields(value: unknown): DatabaseFields | null {
  if (typeof value !== 'object' || value === null) return null;
  const candidate = value as DatabaseFields;
  return typeof candidate.code === 'string' && CODE.test(candidate.code) ? candidate : null;
}

/** An address is personal data wherever it appears, and a long opaque run is usually a credential. */
export function redactSecrets(text: string): string {
  return text
    .replace(/[^\s@,;"']+@[^\s@,;"']+\.[^\s@,;"']+/g, '<adres>')
    .replace(/[A-Za-z0-9_-]{24,}/g, '<gizli>');
}

export function loggableError(error: unknown): string {
  if (!(error instanceof Error)) return 'error';

  const fields = databaseFields(error) ?? databaseFields((error as { cause?: unknown }).cause);
  if (fields) {
    // No `detail`, and no `message`: both quote the value that was refused
    // ("Key (email)=(...) already exists").
    const where = fields.constraint_name ?? fields.table_name ?? fields.routine;
    return `db ${fields.code}${where ? ` (${where})` : ''}`;
  }

  const firstLine = error.message.split('\n', 1)[0] ?? '';
  return redactSecrets(`${error.name}: ${firstLine}`).slice(0, MAX_LENGTH);
}
