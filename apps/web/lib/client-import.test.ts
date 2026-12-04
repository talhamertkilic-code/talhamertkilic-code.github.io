import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  NO_SEGMENT,
  decodeText,
  interpret,
  normalise,
  parseCsv,
  readClientFile,
  readXlsx,
  templateCsv,
  withSegments,
} from './client-import';

/**
 * Reading a firm's client spreadsheet, in the two dialects a Turkish office has.
 *
 * The fixture is built by `fixtures/make-muvekkil-listesi.py` the way Excel lays
 * a workbook out: shared strings, a rich-text run with a phonetic hint, an
 * inline string, a number, sparse cells, and the first sheet stored under the
 * second file name.
 */

const here = dirname(fileURLToPath(import.meta.url));
const xlsx = new Uint8Array(readFileSync(join(here, 'fixtures', 'muvekkil-listesi.xlsx')));

/** "Yatırımcı;Ödeme kuruluşu" as Excel-TR saves it: Windows-1254, not UTF-8. */
function windows1254(text: string): Uint8Array {
  const table: Record<string, number> = { ı: 0xfd, İ: 0xdd, ş: 0xfe, Ş: 0xde, ğ: 0xf0, Ğ: 0xd0, ü: 0xfc, Ü: 0xdc, ö: 0xf6, Ö: 0xd6, ç: 0xe7, Ç: 0xc7 };
  return Uint8Array.from([...text].map((ch) => table[ch] ?? ch.charCodeAt(0)));
}

describe('text as Excel writes it', () => {
  it('reads Windows-1254 when the bytes are not UTF-8, and UTF-8 when they are', () => {
    expect(decodeText(windows1254('Yatırımcı;Ödeme kuruluşu'))).toBe('Yatırımcı;Ödeme kuruluşu');
    expect(decodeText(new TextEncoder().encode('\uFEFFYatırımcı'))).toBe('Yatırımcı');
  });

  it('compares labels without case, Turkish dotted letters or punctuation', () => {
    expect(normalise('ÖDEME KURULUŞU')).toBe('odeme kurulusu');
    expect(normalise('İnşaat')).toBe('insaat');
    expect(normalise('E-posta')).toBe('e posta');
  });

  it('parses a semicolon file with quoted fields, a comma file, and a tab file', () => {
    expect(parseCsv('a;"b;c";"d ""e"""\r\n1;2;3\r\n')).toEqual([['a', 'b;c', 'd "e"'], ['1', '2', '3']]);
    expect(parseCsv('a,b\n"x\ny",z')).toEqual([['a', 'b'], ['x\ny', 'z']]);
    expect(parseCsv('a\tb\n1\t2')).toEqual([['a', 'b'], ['1', '2']]);
  });
});

describe('an .xlsx read without a library', () => {
  it('reads the first sheet in workbook order, shared, rich and inline strings alike', async () => {
    const table = await readXlsx(xlsx);
    expect(table[0]).toEqual(['Ad Soyad', 'E-posta', 'Telefon', 'Segment', 'Lisans', 'Sektör', 'Dil']);
    expect(table[1]?.[1]).toBe('finans@ornekodeme.com');
    expect(table[2]?.[1]).toBe('LEGAL@ExampleFund.com');
    expect(table[2]?.[2]).toBe('5550000000');
    expect(table[2]?.[5]).toBe('Sermaye piyasası & portföy');
    expect(table[3]?.[3]).toBe('Girişimci');
    expect(table.flat()).not.toContain('Bu sayfa okunmamalı');
  });

  it('turns rows into clients, and reads nothing from the columns it does not need', async () => {
    const parsed = await readClientFile({ name: 'muvekkil-listesi.xlsx', arrayBuffer: async () => xlsx.slice().buffer });

    expect(parsed.columns).toEqual({
      email: 'E-posta', segments: 'Segment', licenses: 'Lisans', sectors: 'Sektör', language: 'Dil',
    });
    // Named on the screen, and nothing from them is in any parsed row.
    expect(parsed.ignored).toEqual(['Ad Soyad', 'Telefon']);
    expect(JSON.stringify(parsed.rows)).not.toMatch(/Örnek Kişi|0555/);

    const [first, second, third, fourth] = parsed.rows;
    expect(first).toMatchObject({
      line: 2,
      email: 'finans@ornekodeme.com',
      segments: ['investor'],
      licenses: ['payment_institution', 'e_money_institution'],
      sectors: ['fintech_payments'],
      language: 'tr',
      problems: [],
    });
    expect(second).toMatchObject({
      email: 'legal@examplefund.com',
      segments: ['entrepreneur', 'investor'],
      licenses: ['portfolio_manager'],
      language: 'en',
      unknown: ['Sermaye piyasası & portföy'],
    });
    expect(third?.problems).toEqual(['Geçerli bir e-posta adresi değil.']);
    expect(third?.unknown).toEqual(['Bakkal']);
    expect(fourth).toMatchObject({ line: 5, email: 'insaat@ornek.com', segments: ['entrepreneur'], problems: [] });
  });
});

describe('the template we offer', () => {
  it('reads back as the clients it describes', () => {
    const parsed = interpret(parseCsv(decodeText(new TextEncoder().encode(templateCsv()))));
    expect(parsed.ignored).toEqual([]);
    expect(parsed.rows.every((r) => r.problems.length === 0 && r.unknown.length === 0)).toBe(true);
    expect(parsed.rows.map((r) => r.licenses)).toEqual([['payment_institution'], ['public_contractor'], ['portfolio_manager']]);
    expect(parsed.rows[1]?.topics).toEqual(['public_procurement', 'labour']);
    expect(parsed.rows[2]?.language).toBe('en');
  });

  it('reads a file with no header as addresses in the first column', () => {
    const parsed = interpret([['bir@ornek.com'], ['iki@ornek.com']]);
    expect(parsed.rows.map((r) => r.email)).toEqual(['bir@ornek.com', 'iki@ornek.com']);
    // No segment column: every row says so, rather than the import guessing one.
    expect(parsed.rows[0]?.problems).toEqual([NO_SEGMENT]);
  });
});

/** The shapes a real firm's spreadsheet turns out to have. */
describe('a list as a firm actually keeps it', () => {
  it('finds the header under the title the firm put above it', () => {
    const parsed = interpret(
      parseCsv(['MÜVEKKİL LİSTESİ - 2026', '', 'E-posta;Segment', 'kemal@ornek.com;Yatırımcı'].join('\n')),
    );
    expect(parsed.columns).toEqual({ email: 'E-posta', segments: 'Segment' });
    expect(parsed.rows.map((r) => [r.line, r.email, r.segments, r.problems])).toEqual([
      // The line number is the one Excel shows, title included.
      [3, 'kemal@ornek.com', ['investor'], []],
    ]);
  });

  it('starts at the addresses when a titled file has no header at all', () => {
    const parsed = interpret([['Müvekkillerimiz'], [''], ['bir@ornek.com'], ['iki@ornek.com']]);
    expect(parsed.rows.map((r) => r.email)).toEqual(['bir@ornek.com', 'iki@ornek.com']);
  });

  it('takes the address out of "Ad Soyad <adres>" and leaves the name behind', () => {
    const parsed = interpret(parseCsv(['Kişi;E-posta;Segment', 'Ali Veli;"Ali Veli <ali@ornek.com>";Yatırımcı'].join('\n')));
    expect(parsed.ignored).toEqual(['Kişi']);
    const row = parsed.rows[0];
    expect(row?.email).toBe('ali@ornek.com');
    expect(row?.problems).toEqual([]);
    // The name is nowhere in what would be sent (red line #6).
    expect(JSON.stringify(row)).not.toContain('Ali Veli');
  });

  it('gives a whole file one segment when the firm says what it is, and only where it is missing', () => {
    const parsed = interpret(parseCsv(['E-posta;Segment', 'bos@ornek.com;', 'dolu@ornek.com;Girişimci'].join('\n')));
    const filled = withSegments(parsed.rows, ['investor']);
    expect(filled.map((r) => [r.email, r.segments, r.problems])).toEqual([
      ['bos@ornek.com', ['investor'], []],
      ['dolu@ornek.com', ['entrepreneur'], []],
    ]);
    // Nothing is assumed while the firm has not said.
    expect(withSegments(parsed.rows, [])[0]?.problems).toEqual([NO_SEGMENT]);
  });

  it('still refuses a row whose address is not one, whatever the firm declares', () => {
    const parsed = interpret(parseCsv(['E-posta;Segment', 'bozuk-adres;'].join('\n')));
    expect(withSegments(parsed.rows, ['investor'])[0]?.problems).toEqual(['Geçerli bir e-posta adresi değil.']);
  });
});
