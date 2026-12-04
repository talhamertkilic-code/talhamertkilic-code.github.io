import { sql } from 'drizzle-orm';
import type { Database } from './client.js';
import { withTenant } from './client.js';

/**
 * The firm's sending mailbox: an SMTP connection, stored once and used by the
 * worker on every send.
 *
 * Replaced the OAuth grant on 2026-09-25. What is stored changed completely and
 * what is protected did not: the password is sealed with AES-256-GCM against the
 * org id before it arrives here, mr_app cannot select the sealed column at all
 * (20260919140000), and disconnecting drops the secret through a trigger rather
 * than through code that has to remember.
 */

export type SmtpSecurity = 'tls' | 'starttls';

export interface MailboxConnection {
  emailAddress: string;
  host: string;
  port: number;
  security: SmtpSecurity;
  username: string;
  /**
   * The firm's own server, whose certificate cannot be verified.
   *
   * False for every hosted provider and for every firm that never sees the
   * question. See migration 20260925110000 for what is given up and what is not.
   */
  allowInvalidCert: boolean;
}

export interface ConnectMailboxInput extends MailboxConnection {
  userId: string;
  /** Already sealed against this firm's id. The plaintext never reaches here. */
  passwordCiphertext: string;
  tokenKeyVersion: number;
}

/**
 * Store the connection, replacing whatever was connected before.
 *
 * The old account is revoked rather than deleted: `deliveries` point at it, and
 * those rows are the firm's ETK evidence that a message was sent. Deleting the
 * account would either take the evidence with it or leave it dangling.
 *
 * Both writes in one transaction, because the partial unique index allows only
 * one live account per firm - a gap between them would be a window in which the
 * insert fails and the firm has no sending account at all.
 */
export async function connectMailbox(
  db: Database,
  orgId: string,
  input: ConnectMailboxInput,
): Promise<{ emailAccountId: string; replaced: boolean }> {
  return withTenant(
    db,
    orgId,
    async (tx) => {
      const previous = await tx.execute<{ id: string }>(sql`
        update email_accounts
           set revoked_at = now(),
               revoked_by_user_id = ${input.userId}::uuid,
               last_error = 'Yeni bir posta kutusu bağlandı.'
         where org_id = ${orgId}::uuid and revoked_at is null
        returning id
      `);

      const inserted = await tx.execute<{ id: string }>(sql`
        insert into email_accounts
          (org_id, email_address, smtp_host, smtp_port, smtp_security, smtp_username,
           smtp_password_ciphertext, smtp_allow_invalid_cert, token_key_version,
           connected_by_user_id)
        values (
          ${orgId}::uuid, ${input.emailAddress}, ${input.host}, ${input.port},
          ${input.security}::smtp_security, ${input.username},
          ${input.passwordCiphertext}, ${input.allowInvalidCert}, ${input.tokenKeyVersion},
          ${input.userId}::uuid
        )
        returning id
      `);

      const id = inserted[0]?.id;
      if (!id) throw new Error('email account insert returned no id');

      // The host and the port, never the address and never the password: the
      // audit answers "which server did this firm connect, and when?" without
      // becoming a second place either credential lives.
      await tx.execute(sql`
        insert into audit_log (org_id, actor_user_id, action, subject_type, subject_id, metadata)
        values (
          ${orgId}::uuid, ${input.userId}::uuid, 'mailbox.connected', 'email_accounts',
          ${id}::uuid,
          ${JSON.stringify({
            host: input.host,
            port: input.port,
            security: input.security,
            // Recorded because it is a security decision the firm made, and the
            // audit log is where this project keeps answers to "who decided
            // that, and when?".
            allowInvalidCert: input.allowInvalidCert,
            replacedPrevious: previous.length > 0,
          })}::jsonb
        )
      `);

      return { emailAccountId: id, replaced: previous.length > 0 };
    },
    input.userId,
  );
}

export interface StoredMailbox extends MailboxConnection {
  id: string;
  connectedAt: Date;
  lastErrorAt: Date | null;
  lastError: string | null;
}

/**
 * What the panel draws.
 *
 * Every column here is one mr_app is granted; the sealed password is not among
 * them and is not selected. A route that cannot read the secret cannot leak it,
 * whatever it is later asked to return.
 */
export async function loadMailbox(
  db: Database,
  orgId: string,
): Promise<StoredMailbox | null> {
  return withTenant(db, orgId, async (tx) => {
    const rows = await tx.execute<{
      id: string;
      email_address: string;
      smtp_host: string;
      smtp_port: number;
      smtp_security: SmtpSecurity;
      smtp_username: string;
      smtp_allow_invalid_cert: boolean;
      connected_at: string;
      last_error_at: string | null;
      last_error: string | null;
    }>(sql`
      select id, email_address, smtp_host, smtp_port, smtp_security, smtp_username,
             smtp_allow_invalid_cert, connected_at, last_error_at, last_error
        from email_accounts
       where org_id = ${orgId}::uuid and revoked_at is null
       limit 1
    `);

    const row = rows[0];
    return row
      ? {
          id: row.id,
          emailAddress: row.email_address,
          host: row.smtp_host,
          port: row.smtp_port,
          security: row.smtp_security,
          username: row.smtp_username,
          allowInvalidCert: row.smtp_allow_invalid_cert,
          connectedAt: new Date(row.connected_at),
          lastErrorAt: row.last_error_at ? new Date(row.last_error_at) : null,
          lastError: row.last_error,
        }
      : null;
  });
}

/**
 * Disconnect the firm's mailbox.
 *
 * The password goes with the connection - `app.forget_revoked_mailbox_key`
 * empties the column on the way through - so this is a complete withdrawal on
 * our side, unlike the OAuth arrangement it replaced, where the grant also had
 * to be revoked at the provider. There is no second switch to explain.
 */
export async function revokeMailbox(
  db: Database,
  orgId: string,
  userId: string,
): Promise<{ revoked: boolean }> {
  return withTenant(
    db,
    orgId,
    async (tx) => {
      const rows = await tx.execute<{ id: string }>(sql`
        update email_accounts
           set revoked_at = now(),
               revoked_by_user_id = ${userId}::uuid,
               last_error = 'Büro tarafından bağlantı kesildi.'
         where org_id = ${orgId}::uuid and revoked_at is null
        returning id
      `);

      if (rows.length === 0) return { revoked: false };

      await tx.execute(sql`
        insert into audit_log (org_id, actor_user_id, action, subject_type, subject_id, metadata)
        values (
          ${orgId}::uuid, ${userId}::uuid, 'mailbox.disconnected', 'email_accounts',
          ${rows[0]?.id}::uuid, '{}'::jsonb
        )
      `);

      return { revoked: true };
    },
    userId,
  );
}

/**
 * Record that the provider refused us.
 *
 * Surfaced in the panel next to the connection, because the firm is the only one
 * who can fix it - an expired app password, a tenant that turned SMTP AUTH off -
 * and a mailbox that has quietly stopped working is the failure this product can
 * least afford.
 */
export async function recordMailboxError(
  db: Database,
  orgId: string,
  message: string,
): Promise<void> {
  await withTenant(db, orgId, async (tx) => {
    await tx.execute(sql`
      update email_accounts
         set last_error_at = now(), last_error = ${message}
       where org_id = ${orgId}::uuid and revoked_at is null
    `);
  });
}
