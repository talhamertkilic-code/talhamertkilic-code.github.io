import { describe, expect, it, vi } from 'vitest';
import { createUnsubscribeHandler } from './unsubscribe.js';

const validToken = 'abcdefghijklmnop1234';

function handler(found = true) {
  const honour = vi.fn(async () => ({ found, erased: found }));
  return { handle: createUnsubscribeHandler({ honour }), honour };
}

describe('GET does not unsubscribe anybody', () => {
  /**
   * Mail clients, security gateways and link scanners fetch every URL in a
   * message before a human sees it. Acting on GET would unsubscribe people who
   * never clicked, and the firm would find out when a client asked why the
   * bulletins stopped.
   */
  it('shows a confirmation form instead of acting', async () => {
    const { handle, honour } = handler();
    const response = await handle('GET', validToken);

    expect(honour).not.toHaveBeenCalled();
    expect(response.status).toBe(200);
    expect(response.body).toContain('<form method="post"');
    expect(response.body).toContain(`/abonelik/${validToken}`);
  });

  it('does not reflect anything odd from the path into the form', async () => {
    const { handle } = handler();
    const response = await handle('GET', 'abc"><script>alert(1)</script>');
    expect(response.body).not.toContain('<script>');
  });
});

describe('POST performs the opt-out', () => {
  it('honours the token', async () => {
    const { handle, honour } = handler();
    const response = await handle('POST', validToken);

    expect(honour).toHaveBeenCalledWith(validToken);
    expect(response.status).toBe(200);
    expect(response.body).toContain('Abonelik sonlandırıldı');
  });

  it('refuses any other method', async () => {
    const { handle, honour } = handler();
    const response = await handle('DELETE', validToken);
    expect(response.status).toBe(405);
    expect(honour).not.toHaveBeenCalled();
  });
});

describe('the endpoint tells an attacker nothing', () => {
  /**
   * A different answer for an unknown token turns this into an oracle for
   * checking whether an address is on a firm's client list - exactly the fact
   * the rest of the system exists to keep private.
   */
  it('answers identically for a known and an unknown token', async () => {
    const known = await handler(true).handle('POST', validToken);
    const unknown = await handler(false).handle('POST', validToken);
    expect(known).toEqual(unknown);
  });

  it('answers identically for a token that could never have been issued', async () => {
    const real = await handler(true).handle('POST', validToken);
    const nonsense = await handler(true).handle('POST', 'short');
    expect(nonsense.status).toBe(real.status);
    expect(nonsense.body).toBe(real.body);
  });

  it('does not reach the database for a token of the wrong shape', async () => {
    const { handle, honour } = handler();
    await handle('POST', '../../etc/passwd');
    expect(honour).not.toHaveBeenCalled();
  });
});

describe('logging', () => {
  /**
   * The token is a bearer credential for one person's subscription. A log line
   * containing it is a copy of it, sitting somewhere with weaker access rules
   * than the database it came from.
   */
  it('never writes the token to the log', async () => {
    const events: Record<string, unknown>[] = [];
    const handle = createUnsubscribeHandler({
      honour: async () => ({ found: true, erased: true }),
      log: (event) => events.push(event),
    });

    await handle('POST', validToken);

    expect(events).toHaveLength(1);
    expect(JSON.stringify(events)).not.toContain(validToken);
  });
});

/**
 * What the page says the button does.
 *
 * Confirming does not only stop the mail any more: it erases the reader's
 * record at the firm. A person is entitled to know that before they press it,
 * and afterwards to know exactly what could not be erased and why - "everything
 * was deleted" would not be true, and the ETK retention is the reason.
 */
describe('what the reader is told', () => {
  it('says the record will be deleted, before the button', async () => {
    const { handle } = handler();
    const page = (await handle('GET', validToken)).body;

    expect(page).toContain('silinir');
    expect(page).toContain('geri alınamaz');
  });

  it('says what survives the erasure, and on what legal basis', async () => {
    const { handle } = handler();
    const page = (await handle('POST', validToken)).body;

    expect(page).toContain('silindi');
    // The suppression fingerprint, which is what keeps the opt-out honoured.
    expect(page).toContain('özet');
    // And the delivery records, which ETK puts on the firm for three years.
    expect(page).toContain('6563');
  });

  /**
   * Still the same page for a token that means nothing. A different answer for
   * an unknown token turns this endpoint into a way to check whether an address
   * is on a firm's client list, which is the fact the whole system is built to
   * keep private.
   */
  it('says the same thing for a token that erased nobody', async () => {
    const found = await handler(true).handle('POST', validToken);
    const missing = await handler(false).handle('POST', validToken);

    expect(missing.body).toBe(found.body);
    expect(missing.status).toBe(found.status);
  });
});
