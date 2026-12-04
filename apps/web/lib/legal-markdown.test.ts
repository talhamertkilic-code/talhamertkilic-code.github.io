import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseLegalSource, splitHeading, toBlocks } from './legal-markdown';
import { TRIAL } from './product';

/**
 * The texts people accept in the panel are the texts the site shows.
 *
 * `apps/api/legal/*.md` is hashed on acceptance and rendered on /yasal; these
 * tests read the real files, so a text that stops parsing - or a fact in it that
 * stops matching the product - fails here rather than on a lawyer's desk.
 */

const LEGAL_DIR = join(__dirname, '..', '..', 'api', 'legal');
const SLUGS = ['kvkk-aydinlatma', 'kullanim-kosullari', 'veri-isleme-sozlesmesi'] as const;
const read = (slug: string) => readFileSync(join(LEGAL_DIR, `${slug}.md`), 'utf8');

describe('the accepted legal texts', () => {
  it.each(SLUGS)('%s parses into a title, a version and sections', (slug) => {
    const doc = parseLegalSource(read(slug));
    expect(doc.title.length).toBeGreaterThan(0);
    expect(doc.version).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(doc.sections.length).toBeGreaterThan(3);
    // Every section id is unique, or the table of contents jumps to the wrong place.
    expect(new Set(doc.sections.map((s) => s.id)).size).toBe(doc.sections.length);
  });

  it('each carries the version its latest migration makes current', () => {
    // 20260928100000 for all three; 20261002100000 moved the notice alone;
    // 20261005110000 moved the notice and the terms (the mailed reset code);
    // 20261005150000 moved the agreement (every package sends to clients);
    // 20261009100000 moved all three (company details live on /iletisim#kunye).
    const versions = Object.fromEntries(SLUGS.map((slug) => [slug, parseLegalSource(read(slug)).version]));
    expect(versions).toEqual({
      'kvkk-aydinlatma': '2026-10-09',
      'kullanim-kosullari': '2026-10-09',
      'veri-isleme-sozlesmesi': '2026-10-09',
    });
  });

  /**
   * KVKK Board principle decision 2026/347 (18.02.2026): a notice is read, not
   * approved, and explicit consent is asked only for processing that rests on
   * it - asking it otherwise misleads the person. None of ours does.
   */
  it('asks no one to accept the notice, and says no consent is being asked', () => {
    const notice = read('kvkk-aydinlatma');
    expect(notice).not.toMatch(/kabul ediyorum|onaylıyorum/i);
    expect(notice).toContain('Açık rıza istemiyoruz');
    expect(notice).toContain('okudum, bilgilendirildim');
  });

  it('keeps the anchors other pages link to', () => {
    const ids = parseLegalSource(read('kvkk-aydinlatma')).sections.map((s) => s.id);
    expect(ids).toContain('haklariniz');
  });

  it('states the trial the product actually gives', () => {
    expect(read('kullanim-kosullari')).toContain(`${TRIAL.days} gün ücretsiz`);
  });

  it('no longer describes the mailbox as OAuth or the user as an email address', () => {
    for (const slug of SLUGS) {
      const text = read(slug);
      expect(text, slug).not.toMatch(/Gmail|Outlook|erişim anahtarı|gönderme izni/);
      expect(text, slug).not.toMatch(/kayıtlı e-posta adresinizden/);
    }
  });

  it('names no court: a forum clause would not bind a lawyer (HMK m.17)', () => {
    expect(read('kullanim-kosullari')).toContain('yetki sözleşmesi yapılmamıştır');
  });
});

describe('the markdown subset', () => {
  it('drops a section number and honours an explicit id', () => {
    expect(splitHeading('8. Haklarınız {#haklariniz}')).toEqual({ text: 'Haklarınız', id: 'haklariniz' });
    expect(splitHeading('2. Bu metin kimi kapsar')).toEqual({ text: 'Bu metin kimi kapsar', id: 'bu-metin-kimi-kapsar' });
  });

  it('reads paragraphs, lists with continuation lines, and tables', () => {
    const blocks = toBlocks([
      'Bir paragraf',
      'iki satır.',
      '',
      '- birinci',
      '  devamı',
      '- ikinci',
      '',
      '| A | B |',
      '|---|---|',
      '| 1 | 2 |',
    ]);
    expect(blocks).toEqual([
      { kind: 'p', text: 'Bir paragraf iki satır.' },
      { kind: 'ul', items: ['birinci devamı', 'ikinci'] },
      { kind: 'table', head: ['A', 'B'], rows: [['1', '2']] },
    ]);
  });
});
