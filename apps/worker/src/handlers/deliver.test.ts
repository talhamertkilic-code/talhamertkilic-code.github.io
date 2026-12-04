import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Config } from '@mr/core';
import type { Database } from '@mr/db';
import { EmailSendError, type EmailSender, type SmtpSettings } from '@mr/delivery';
import { createDeliverHandler, type DeliverDeps } from './deliver.js';
import type { QueueMessage } from '../consumer.js';

/**
 * The handler that sends a real email to a real client.
 *
 * It had no test. Every gate around it is exercised somewhere - the triggers in
 * the database, the targeting as a pure function, the MIME in packages/delivery -
 * and the code that decides whether to call the provider, in what order, and what
 * to write down afterwards, was covered by nothing.
 *
 * The order is the part worth pinning. Between loading a delivery and handing it
 * to Gmail there is a claim, and the claim is what stops a crash after the
 * provider accepted the message from sending the client a second copy. A
 * refactor that hoists the send above it would break nothing visible and would
 * quietly restore the duplicate.
 */

vi.mock('@mr/db', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    loadSendableDelivery: vi.fn(),
    loadDeliveryEntries: vi.fn(),
    loadPendingItems: vi.fn(),
    createDelivery: vi.fn(),
    activeEmailAccountId: vi.fn(),
    cancelItemsForDepartedRecipients: vi.fn(),
    claimDeliveryForSending: vi.fn(),
    markDeliverySent: vi.fn(),
    markDeliveryFailed: vi.fn(),
    cancelDelivery: vi.fn(),
    recordMailboxError: vi.fn(),
    digestCadenceOf: vi.fn(),
  };
});

type Mock = ReturnType<typeof vi.fn>;

async function stubs(): Promise<Record<string, Mock>> {
  return (await import('@mr/db')) as unknown as Record<string, Mock>;
}

const ORG = '7f3a1c22-0000-4000-8000-0000000000a1';
const DELIVERY = '7f3a1c22-0000-4000-8000-0000000000b2';

const message = (payload: Record<string, unknown>): QueueMessage => ({
  msgId: 1,
  readCount: 1,
  enqueuedAt: new Date(),
  payload,
});

const config = {
  TOKEN_ENCRYPTION_KEY: Buffer.alloc(32).toString('base64'),
  PUBLIC_BASE_URL: 'https://example.test',
} as unknown as Config;

/** A delivery that would go out, if nothing stopped it. */
const sendable = {
  delivery_id: DELIVERY,
  subject_tr: 'Bu haftanın mevzuat özeti',
  attempt_count: 0,
  recipient_email: 'muvekkil@example.com',
  recipient_name: 'Ayşe Yılmaz',
  unsubscribe_token: 'tok-1',
  email_account_id: 'acc-1',
  sender_address: 'buro@example.com',
  smtp_host: 'smtp.example.test',
  smtp_port: 465,
  smtp_security: 'tls',
  smtp_username: 'buro@example.com',
  smtp_password_ciphertext: 'sealed',
  token_key_version: 1,
  daily_send_limit: 100,
  reply_to_address: null,
  brand_color: null,
  digest_cadence: 'daily',
  is_immediate: false,
  privacy_notice_url: null,
  unsubscribe_base: 'https://example.test',
  sent_today: 0,
};

const entry = {
  title: 'Yönetmelik değişikliği',
  body_tr: 'Özet metni.',
  source_name_tr: 'Resmî Gazete',
  source_url: 'https://example.test/x',
  official_ref: '33364',
  published_at: null,
  is_critical: false,
};

const logs: Record<string, unknown>[] = [];

/** A sender that does whatever the test needs and never leaves the machine. */
function senderThat(send: EmailSender['send']): EmailSender {
  return { send };
}

function deliver(over: Partial<DeliverDeps> = {}, sender?: EmailSender) {
  return createDeliverHandler({
    db: {} as Database,
    config,
    log: (event) => logs.push(event),
    senderFor: () => sender ?? senderThat(async () => ({ providerMessageId: 'msg-1' })),
    ...over,
  });
}

beforeEach(async () => {
  vi.clearAllMocks();
  logs.length = 0;
  const s = await stubs();
  s['loadSendableDelivery']?.mockResolvedValue(sendable);
  s['loadDeliveryEntries']?.mockResolvedValue([entry]);
  s['digestCadenceOf']?.mockResolvedValue('daily');
  s['claimDeliveryForSending']?.mockResolvedValue(true);
  s['cancelItemsForDepartedRecipients']?.mockResolvedValue(0);
  s['activeEmailAccountId']?.mockResolvedValue('acc-1');
  s['loadPendingItems']?.mockResolvedValue([]);
  s['createDelivery']?.mockResolvedValue({ created: true, deliveryId: DELIVERY });
});

/**
 * Refreshing the access token is the one step that would reach Google. It is
 * stubbed at the module boundary so no test here can leave the machine.
 */
vi.mock('@mr/delivery', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
  };
});

vi.mock('@mr/core', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, openToken: vi.fn().mockReturnValue('refresh-token') };
});

describe('sending one delivery', () => {
  it('sends it and records the provider message id', async () => {
    const s = await stubs();
    const sent: unknown[] = [];
    const sender = senderThat(async (m) => {
      sent.push(m);
      return { providerMessageId: 'gmail-42' };
    });

    const result = await deliver({}, sender)(message({ orgId: ORG, deliveryId: DELIVERY }));

    expect(result).toEqual({ ok: true });
    expect(sent).toHaveLength(1);
    expect(s['markDeliverySent']).toHaveBeenCalledWith({}, ORG, DELIVERY, 'gmail-42');
  });

  /**
   * The ordering that the duplicate-on-crash fix depends on. If the claim ever
   * moves below the provider call, a worker dying in between goes back to
   * leaving the row `pending` for somebody else to send again.
   */
  it('claims the delivery before handing it to the provider', async () => {
    const s = await stubs();
    const order: string[] = [];
    s['claimDeliveryForSending']?.mockImplementation(async () => {
      order.push('claim');
      return true;
    });
    const sender = senderThat(async () => {
      order.push('send');
      return { providerMessageId: 'gmail-42' };
    });

    await deliver({}, sender)(message({ orgId: ORG, deliveryId: DELIVERY }));

    expect(order).toEqual(['claim', 'send']);
  });

  it('sends nothing when the claim is refused', async () => {
    const s = await stubs();
    s['claimDeliveryForSending']?.mockResolvedValue(false);
    let sends = 0;
    const sender = senderThat(async () => {
      sends += 1;
      return { providerMessageId: 'x' };
    });

    const result = await deliver({}, sender)(message({ orgId: ORG, deliveryId: DELIVERY }));

    expect(sends).toBe(0);
    expect(result).toMatchObject({ ok: false });
    expect(s['markDeliverySent']).not.toHaveBeenCalled();
  });

  /**
   * A gate closed between bundling and sending: the client opted out, the firm
   * dropped to Solo, the mailbox was disconnected. All ordinary, none worth an
   * alert - an operator trained to ignore a channel is worse than no channel.
   */
  it('cancels rather than sends when the gates have closed', async () => {
    const s = await stubs();
    s['loadSendableDelivery']?.mockResolvedValue(null);
    let sends = 0;
    const sender = senderThat(async () => {
      sends += 1;
      return { providerMessageId: 'x' };
    });

    const result = await deliver({}, sender)(message({ orgId: ORG, deliveryId: DELIVERY }));

    expect(result).toEqual({ ok: true });
    expect(sends).toBe(0);
    expect(s['cancelDelivery']).toHaveBeenCalled();
    expect(s['claimDeliveryForSending']).not.toHaveBeenCalled();
  });

  /**
   * Reconnecting is a person's job, so retrying it forever helps nobody.
   *
   * There are no scopes to check any more - SMTP has no read verb, which is why
   * red line #7 became structural when the mailbox moved off OAuth. What takes
   * the gate's place is the server refusing the login, and the one thing the
   * handler must do with it is stop and tell the firm where to look.
   */
  it('fails permanently when the mail server rejects the credentials', async () => {
    const s = await stubs();
    const handler = deliver({
      senderFor: () =>
        senderThat(async () => {
          throw new EmailSendError('535 5.7.8 Username and Password not accepted', false, undefined, true);
        }),
    });

    const result = await handler(message({ orgId: ORG, deliveryId: DELIVERY }));

    expect(result).toMatchObject({ ok: false, permanent: true });
    expect(s['markDeliveryFailed']).toHaveBeenCalledWith(
      {}, ORG, DELIVERY, expect.any(String), { permanent: true },
    );
    // Put where the only person who can fix it will see it.
    expect(s['recordMailboxError']).toHaveBeenCalled();
  });

  /**
   * Our ceiling sits below Gmail's, which locks an account for 24 hours when its
   * own limit is hit. Stopping first turns a day-long outage into a few hours.
   */
  it('defers instead of sending when the daily limit is reached', async () => {
    const s = await stubs();
    s['loadSendableDelivery']?.mockResolvedValue({ ...sendable, sent_today: 100, daily_send_limit: 100 });
    let sends = 0;
    const sender = senderThat(async () => {
      sends += 1;
      return { providerMessageId: 'x' };
    });

    const result = await deliver({}, sender)(message({ orgId: ORG, deliveryId: DELIVERY }));

    expect(sends).toBe(0);
    expect(result).toMatchObject({ ok: false });
    expect(result).not.toMatchObject({ permanent: true });
    expect(s['claimDeliveryForSending']).not.toHaveBeenCalled();
  });

  it('retries a transient provider failure and gives up on a permanent one', async () => {
    const s = await stubs();

    const transient = senderThat(() => {
      throw new EmailSendError('rate limited', true);
    });
    await deliver({}, transient)(message({ orgId: ORG, deliveryId: DELIVERY }));
    expect(s['markDeliveryFailed']).toHaveBeenLastCalledWith(
      {}, ORG, DELIVERY, expect.any(String), { permanent: false },
    );

    const permanent = senderThat(() => {
      throw new EmailSendError('address rejected', false);
    });
    await deliver({}, permanent)(message({ orgId: ORG, deliveryId: DELIVERY }));
    expect(s['markDeliveryFailed']).toHaveBeenLastCalledWith(
      {}, ORG, DELIVERY, expect.any(String), { permanent: true },
    );
  });

  /**
   * CLAUDE.md: no personal data in logs, the address included. The log has to
   * answer "did you tell my client?" without becoming a second copy of the
   * client list - so it carries the provider's id and never the recipient.
   */
  it('never writes the client address into a log line', async () => {
    await deliver()(message({ orgId: ORG, deliveryId: DELIVERY }));

    const written = JSON.stringify(logs);
    expect(written).not.toContain('muvekkil@example.com');
    expect(written).not.toContain('Ayşe');
    expect(written).toContain('msg-1');
  });

  /**
   * The connection reaches the sender as the row holds it, with the password
   * unsealed and nothing else changed.
   *
   * This is what the two provider-specific tests here used to prove between
   * them, and it is now one test because there is one transport. What matters
   * is the same: the firm's own server, the firm's own address, and a password
   * that is opened from the seal rather than read from a column.
   */
  it('sends through the firm’s own SMTP connection', async () => {
    const s = await stubs();
    s['loadSendableDelivery']?.mockResolvedValue({
      ...sendable,
      smtp_host: 'smtp.office365.com',
      smtp_port: 587,
      smtp_security: 'starttls',
      smtp_username: 'avukat@buro.av.tr',
    });

    const seen: { settings?: SmtpSettings; from?: string } = {};
    const handler = deliver({
      senderFor: (settings, from) => {
        seen.settings = settings;
        seen.from = from;
        return senderThat(async () => ({ providerMessageId: '<id@buro.example.com>' }));
      },
    });

    expect(await handler(message({ orgId: ORG, deliveryId: DELIVERY }))).toEqual({ ok: true });
    expect(seen.settings).toMatchObject({
      host: 'smtp.office365.com',
      port: 587,
      security: 'starttls',
      username: 'avukat@buro.av.tr',
    });
    expect(seen.from).toBe('buro@example.com');
    expect(s['markDeliverySent']).toHaveBeenCalledWith({}, ORG, DELIVERY, '<id@buro.example.com>');
  });

  /**
   * Without the key the sealed password cannot be opened, so nothing can be
   * sent - and that is a deployment problem rather than a provider one, which
   * is why it is permanent rather than retried.
   */
  it('refuses when the deployment has no key to open the mailbox password with', async () => {
    const unconfigured = deliver({
      config: { ...config, TOKEN_ENCRYPTION_KEY: undefined } as unknown as Config,
    });

    const result = await unconfigured(message({ orgId: ORG, deliveryId: DELIVERY }));

    expect(result).toMatchObject({
      ok: false,
      permanent: true,
      error: expect.stringContaining('TOKEN_ENCRYPTION_KEY'),
    });
  });

  it('rejects a payload it does not understand, without retrying it forever', async () => {
    const result = await deliver()(message({ nonsense: true }));
    expect(result).toMatchObject({ ok: false, permanent: true });
  });
});

/**
 * The other half of this handler: grouping a firm's approved items into one
 * email per client. It is where "who gets what" is decided, and it was covered
 * by nothing either.
 */
describe('bundling a firm’s approved items', () => {
  const item = (recipientId: string, title: string) => ({
    ...entry,
    item_id: `item-${recipientId}-${title}`,
    recipient_id: recipientId,
    title,
  });

  /** One email per client, not one per document. */
  it('groups every item for a client into a single delivery', async () => {
    const s = await stubs();
    s['loadPendingItems']?.mockResolvedValue([
      item('r1', 'Birinci'),
      item('r1', 'İkinci'),
      item('r2', 'Üçüncü'),
    ]);
    const db = { execute: vi.fn().mockResolvedValue([]) } as unknown as Database;

    const result = await deliver({ db })(message({ bundleForOrgId: ORG }));

    expect(result).toEqual({ ok: true });
    expect(s['createDelivery']).toHaveBeenCalledTimes(2);
    const firstCall = s['createDelivery']?.mock.calls[0]?.[2] as { itemIds: string[] };
    expect(firstCall.itemIds).toHaveLength(2);
  });

  it('words a weekly firm’s compilation as the week’s, and an urgent send as itself', async () => {
    const s = await stubs();
    s['digestCadenceOf']?.mockResolvedValue('weekly');
    s['loadPendingItems']?.mockResolvedValue([item('r1', 'Birinci'), item('r1', 'İkinci')]);
    const db = { execute: vi.fn().mockResolvedValue([]) } as unknown as Database;

    await deliver({ db })(message({ bundleForOrgId: ORG }));
    const weekly = s['createDelivery']?.mock.calls[0]?.[2] as { subjectTr: string };
    expect(weekly.subjectTr).toMatch(/^Bu haftanın mevzuat değişiklikleri/);

    s['createDelivery']?.mockClear();
    s['digestCadenceOf']?.mockClear();
    s['loadPendingItems']?.mockResolvedValue([{ ...item('r1', 'Acil yönetmelik'), is_critical: true }]);
    await deliver({ db })(message({ bundleForOrgId: ORG, immediate: true }));
    const urgent = s['createDelivery']?.mock.calls[0]?.[2] as { subjectTr: string };
    expect(urgent.subjectTr).toBe('Acil: Acil yönetmelik');
    // Not even asked: an urgent letter is not part of any rhythm.
    expect(s['digestCadenceOf']).not.toHaveBeenCalled();
  });

  /**
   * Approval and sending are separated by hours, and a client can leave in
   * between. Closing those items first is what stops them being picked up by the
   * grouping that follows.
   */
  it('closes out departed recipients before grouping anything', async () => {
    const s = await stubs();
    const order: string[] = [];
    s['cancelItemsForDepartedRecipients']?.mockImplementation(async () => {
      order.push('cancel');
      return 2;
    });
    s['loadPendingItems']?.mockImplementation(async () => {
      order.push('load');
      return [];
    });

    await deliver()(message({ bundleForOrgId: ORG }));

    expect(order).toEqual(['cancel', 'load']);
  });

  /**
   * A firm may approve drafts for weeks before connecting a mailbox. The items
   * wait; nobody is alerted, because nothing is wrong.
   */
  it('waits quietly when no mailbox is connected yet', async () => {
    const s = await stubs();
    s['activeEmailAccountId']?.mockResolvedValue(null);

    const result = await deliver()(message({ bundleForOrgId: ORG }));

    expect(result).toEqual({ ok: true });
    expect(s['loadPendingItems']).not.toHaveBeenCalled();
    expect(s['createDelivery']).not.toHaveBeenCalled();
    expect(logs.some((l) => l['reason'] === 'no_email_account')).toBe(true);
  });

  /**
   * The unique index on (recipient, digest date) is the real guard against a
   * double run; this is the handler agreeing with it rather than queueing a
   * second send for a delivery that was not created.
   */
  it('queues nothing for a digest the client already has', async () => {
    const s = await stubs();
    s['loadPendingItems']?.mockResolvedValue([item('r1', 'Birinci')]);
    s['createDelivery']?.mockResolvedValue({ created: false, reason: 'already_bundled' });
    const db = { execute: vi.fn().mockResolvedValue([]) } as unknown as Database;

    await deliver({ db })(message({ bundleForOrgId: ORG }));

    expect((db.execute as unknown as Mock).mock.calls).toHaveLength(0);
    expect(logs.some((l) => l['event'] === 'bundle_duplicate')).toBe(true);
  });
});
