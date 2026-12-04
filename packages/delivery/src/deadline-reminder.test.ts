import { describe, expect, it } from 'vitest';
import { formatDueDateTr, renderDeadlineReminder, type ReminderLine } from './deadline-reminder.js';

const line = (over: Partial<ReminderLine> = {}): ReminderLine => ({
  subjectTr: 'Uzaktan kimlik tespitinde canlılık doğrulaması zorunlu',
  documentTitle: 'Ödeme Hizmetleri Yönetmeliğinde Değişiklik',
  sourceNameTr: 'Resmî Gazete',
  officialRef: 'RG 33364',
  kind: 'effective',
  dueOn: '2027-01-01',
  daysBefore: 7,
  computed: false,
  recipientCount: 3,
  url: 'https://mevzudar.test/panel/mevzuat/d-1',
  ...over,
});

describe('the deadline reminder', () => {
  it('writes the date the way a Turkish reader does', () => {
    expect(formatDueDateTr('2027-01-01')).toBe('1 Ocak 2027');
    expect(formatDueDateTr('2026-12-31')).toBe('31 Aralık 2026');
  });

  it('puts the one date in the subject, and tomorrow ahead of next week', () => {
    expect(renderDeadlineReminder({ lines: [line()], calendarUrl: 'u', settingsUrl: 's' }).subjectTr).toBe(
      '7 gün sonra yürürlükte: Uzaktan kimlik tespitinde canlılık doğrulaması zorunlu',
    );
    const two = renderDeadlineReminder({
      lines: [line(), line({ kind: 'deadline', daysBefore: 1, dueOn: '2026-12-31', subjectTr: 'Bankalar için uyum süresi' })],
      calendarUrl: 'u',
      settingsUrl: 's',
    });
    expect(two.subjectTr).toBe('Uyum takvimi: yarın 1, bu hafta 2 tarih');
    expect(two.textBody.indexOf('31 Aralık 2026')).toBeLessThan(two.textBody.indexOf('1 Ocak 2027'));
  });

  it('says when a date was computed from a period, so it is checked', () => {
    const out = renderDeadlineReminder({ lines: [line({ computed: true })], calendarUrl: 'u', settingsUrl: 's' });
    expect(out.textBody).toContain('süre hesabını teyit edin');
    expect(out.htmlBody).toContain('süre hesabını teyit edin');
  });

  it('carries a count of clients and never anything that names one', () => {
    const out = renderDeadlineReminder({ lines: [line()], calendarUrl: 'u', settingsUrl: 's' });
    expect(out.textBody).toContain('3 müvekkilinizi ilgilendiriyor');
    expect(out.htmlBody).not.toMatch(/@/);
  });

  it('escapes a title that came off a scraped page', () => {
    const out = renderDeadlineReminder({
      lines: [line({ documentTitle: '<script>alert(1)</script>' })],
      calendarUrl: 'u',
      settingsUrl: 's',
    });
    expect(out.htmlBody).not.toContain('<script>');
  });
});
