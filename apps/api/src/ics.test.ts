import { describe, expect, it } from 'vitest';
import { escapeText, foldLine, renderIcs, type IcsItem } from './ics.js';

const item = (over: Partial<IcsItem> = {}): IcsItem => ({
  documentId: 'doc-1',
  kind: 'effective',
  dueOn: '2027-01-01',
  basis: 'explicit_date',
  quote: 'Bu Yönetmelik 1/1/2027 tarihinde yürürlüğe girer.',
  documentTitle: 'Ödeme Hizmetleri Yönetmeliğinde Değişiklik Yapılmasına Dair Yönetmelik',
  officialRef: 'RG 33364',
  sourceNameTr: 'Resmî Gazete',
  subjectTr: 'Uzaktan kimlik tespitinde canlılık doğrulaması zorunlu',
  draftId: 'draft-1',
  ...over,
});

const options = { panelBaseUrl: 'https://mevzudar.test/', now: new Date('2026-09-14T10:15:30.123Z') };

/** Unfold, as a calendar app reads it. */
function unfold(ics: string): string[] {
  return ics.replace(/\r\n /g, '').split('\r\n').filter((l) => l.length > 0);
}

describe('the calendar feed', () => {
  it('escapes what RFC 5545 reserves', () => {
    expect(escapeText('a;b,c\\d\ne')).toBe('a\\;b\\,c\\\\d\\ne');
  });

  it('folds long lines at 75 octets without splitting a Turkish letter', () => {
    const long = `SUMMARY:${'ş'.repeat(80)}`;
    const folded = foldLine(long);
    for (const physical of folded.split('\r\n')) {
      expect(Buffer.byteLength(physical, 'utf8')).toBeLessThanOrEqual(75);
    }
    expect(folded.replace(/\r\n /g, '')).toBe(long);
    expect(folded).not.toContain('�');
  });

  it('writes an all-day event with a stable identity, a link and two reminders', () => {
    const lines = unfold(renderIcs([item()], options));
    expect(lines[0]).toBe('BEGIN:VCALENDAR');
    expect(lines).toContain('UID:doc-1-effective-2027-01-01@mevzudar');
    expect(lines).toContain('DTSTART;VALUE=DATE:20270101');
    expect(lines).toContain('DTEND;VALUE=DATE:20270102');
    expect(lines).toContain('DTSTAMP:20260914T101530Z');
    expect(lines).toContain('SUMMARY:Yürürlük: Uzaktan kimlik tespitinde canlılık doğrulaması zorunlu');
    expect(lines).toContain('URL:https://mevzudar.test/panel/mevzuat/draft-1');
    // At nine in the morning, seven days and one day before - not at midnight.
    expect(lines.filter((l) => l.startsWith('TRIGGER:'))).toEqual(['TRIGGER:-P6DT15H', 'TRIGGER:-PT15H']);
    expect(lines.at(-1)).toBe('END:VCALENDAR');
  });

  it('carries the sentence that set the date, and says when the date was computed', () => {
    const plain = unfold(renderIcs([item()], options)).find((l) => l.startsWith('DESCRIPTION:'));
    expect(plain).toContain('Bu Yönetmelik 1/1/2027 tarihinde yürürlüğe girer.');
    expect(plain).not.toContain('hesaplandı');

    const computed = unfold(renderIcs([item({ basis: 'after_effective', kind: 'deadline' })], options))
      .find((l) => l.startsWith('DESCRIPTION:'));
    expect(computed).toContain('süre hesabını teyit edin');
  });

  it('writes one event per date per document, however many sentences set it', () => {
    const ics = renderIcs([item(), item({ quote: 'Başka bir cümle, aynı tarih için yazılmış.' })], options);
    expect(unfold(ics).filter((l) => l === 'BEGIN:VEVENT')).toHaveLength(1);
  });

  it('ends every line with CRLF, as the format requires', () => {
    const ics = renderIcs([item()], options);
    expect(ics.endsWith('\r\n')).toBe(true);
    expect(ics.replace(/\r\n/g, '')).not.toContain('\n');
  });
});
