import { describe, expect, it } from 'vitest';
import { renderNotification, type NotificationInput } from './notification.js';
import { transportOptions } from './smtp.js';

const base: NotificationInput = {
  pendingCount: 3,
  drafts: [
    {
      title: 'Ödeme Hizmetleri Yönetmeliğinde Değişiklik',
      sourceNameTr: 'Resmî Gazete',
      isCritical: false,
      recipientCount: 4,
    },
    { title: 'SPK Bülteni 2026/34', sourceNameTr: 'SPK', isCritical: false, recipientCount: 2 },
    { title: 'BDDK Kurul Kararı', sourceNameTr: 'BDDK', isCritical: false, recipientCount: 0 },
  ],
  inboxUrl: 'https://app.example/taslaklar',
  settingsUrl: 'https://app.example/ayarlar/bildirimler',
};

function render(over: Partial<NotificationInput> = {}) {
  return renderNotification({ ...base, ...over });
}

describe('no client data leaves the product', () => {
  /**
   * The constraint that shapes this whole message. A lawyer's mailbox sits
   * outside our tenant isolation, syncs to a phone and is often read by an
   * assistant - so who a draft is addressed to stays behind authentication, and
   * the notification carries a number instead.
   */
  it('reports how many clients, never which', () => {
    const { textBody, htmlBody } = render();

    expect(textBody).toContain('4 müvekkil');
    expect(htmlBody).toContain('4 müvekkil');
    // Nothing that could identify one: the input has no names or addresses to
    // begin with, and the type makes it impossible to pass any.
    expect(textBody).not.toMatch(/@[a-z0-9-]+\.[a-z]{2,}/i);
    expect(htmlBody).not.toMatch(/@[a-z0-9-]+\.[a-z]{2,}/i);
  });

  it('says nothing about recipients when a draft is addressed to nobody', () => {
    const { textBody } = render({
      drafts: [{ title: 'X', sourceNameTr: 'Y', isCritical: false, recipientCount: 0 }],
      pendingCount: 1,
    });
    expect(textBody).not.toContain('0 müvekkil');
  });

  it('carries only the titles of published legislation', () => {
    const { textBody } = render();
    // Public documents, already published by the institution.
    expect(textBody).toContain('Ödeme Hizmetleri Yönetmeliğinde Değişiklik');
    expect(textBody).toContain('Resmî Gazete');
  });
});

describe('the subject line', () => {
  it('leads with the critical count when there is one', () => {
    const { subjectTr } = render({
      drafts: [{ title: 'Acil', sourceNameTr: 'RG', isCritical: true, recipientCount: 1 }],
      pendingCount: 4,
    });
    // What a lawyer is deciding at 07:40 on a lock screen is "do I open this now".
    expect(subjectTr).toMatch(/^Acil: 1 mevzuat değişikliği/);
  });

  it('counts them when nothing is critical', () => {
    expect(render().subjectTr).toBe('3 mevzuat özeti onayınızı bekliyor');
  });

  it('reads correctly for a single draft', () => {
    expect(render({ pendingCount: 1, drafts: [base.drafts[0]!] }).subjectTr).toBe(
      '1 mevzuat özeti onayınızı bekliyor',
    );
  });
});

describe('the body', () => {
  it('greets neutrally: no name is kept for anyone', () => {
    expect(render().textBody).toContain('Merhaba,');
    expect(render().textBody).not.toContain('Sayın');
  });

  it('marks the critical ones', () => {
    const { textBody, htmlBody } = render({
      drafts: [{ title: 'Acil Tebliğ', sourceNameTr: 'RG', isCritical: true, recipientCount: 1 }],
      pendingCount: 1,
    });
    expect(textBody).toContain('[ACİL]');
    expect(htmlBody).toContain('ACİL');
  });

  it('shows at most five and says how many are left', () => {
    const many = Array.from({ length: 12 }, (_, i) => ({
      title: `Belge ${i}`,
      sourceNameTr: 'RG',
      isCritical: false,
      recipientCount: 1,
    }));
    const { textBody } = render({ drafts: many, pendingCount: 12 });

    expect(textBody).toContain('Belge 4');
    expect(textBody).not.toContain('Belge 5');
    expect(textBody).toContain('ve 7 tane daha');
  });

  /**
   * The promise the product is built around, restated in every notification.
   * It is the thing a lawyer has to be certain of before trusting a system that
   * writes on their behalf.
   */
  it('repeats that nothing is sent without approval', () => {
    expect(render().textBody).toContain('siz onaylamadan hiçbir müvekkile gönderilmez');
    expect(render().htmlBody).toContain('siz onaylamadan hiçbir müvekkile gönderilmez');
  });

  it('always offers the way to switch it off', () => {
    const { textBody, htmlBody } = render();
    expect(textBody).toContain('https://app.example/ayarlar/bildirimler');
    expect(htmlBody).toContain('href="https://app.example/ayarlar/bildirimler"');
  });

  it('escapes a document title rather than rendering it', () => {
    const { htmlBody } = render({
      drafts: [
        { title: '<img src=x onerror=alert(1)>', sourceNameTr: 'RG', isCritical: false, recipientCount: 1 },
      ],
      pendingCount: 1,
    });
    // Titles come off a scraped page, however official the institution.
    expect(htmlBody).not.toContain('<img');
    expect(htmlBody).toContain('&lt;img');
  });

  it('refuses a javascript: link', () => {
    expect(render({ inboxUrl: 'javascript:alert(1)' }).htmlBody).not.toContain('javascript:');
  });
});

describe('the SMTP connection string', () => {
  /**
   * A wrong port or a missing `smtps:` shows up as mail silently not arriving,
   * which is the hardest kind of failure to attribute.
   */
  it('reads implicit TLS on 465', () => {
    const o = transportOptions('smtps://user:pass@smtp.example.com:465');
    expect(o).toMatchObject({ host: 'smtp.example.com', port: 465, secure: true });
    expect(o.auth).toEqual({ user: 'user', pass: 'pass' });
  });

  it('reads STARTTLS on 587', () => {
    expect(transportOptions('smtp://u:p@smtp.example.com:587')).toMatchObject({
      port: 587,
      secure: false,
    });
  });

  it('refuses to log in unencrypted when a server does not offer STARTTLS', () => {
    // Opportunistic STARTTLS sends the password in the clear to whoever strips
    // the offer from the greeting.
    expect(transportOptions('smtp://u:p@smtp-relay.gmail.com:587').requireTLS).toBe(true);
    expect(transportOptions('smtps://u:p@smtp.gmail.com:465').requireTLS).toBe(false);
    // Only a test's server on this machine is spared.
    expect(transportOptions('smtp://u:p@127.0.0.1:2525').requireTLS).toBe(false);
  });

  it('defaults the port from the scheme rather than guessing one', () => {
    expect(transportOptions('smtps://u:p@host').port).toBe(465);
    expect(transportOptions('smtp://u:p@host').port).toBe(587);
  });

  it('decodes credentials, so a password with a symbol in it still works', () => {
    const o = transportOptions('smtps://user%40domain:p%40ss%2Fword@host:465');
    expect(o.auth).toEqual({ user: 'user@domain', pass: 'p@ss/word' });
  });

  it('omits auth entirely for a relay that takes none', () => {
    expect(transportOptions('smtp://localhost:25').auth).toBeUndefined();
  });

  it('bounds every timeout, so a hung conversation cannot hold a worker', () => {
    const o = transportOptions('smtps://u:p@host');
    expect(o.connectionTimeout).toBeGreaterThan(0);
    expect(o.greetingTimeout).toBeGreaterThan(0);
    expect(o.socketTimeout).toBeGreaterThan(0);
  });
});
