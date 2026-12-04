import { describe, expect, it } from 'vitest';
import { articleBlocks, compilationBlocks, fileNameFor, formatDay, type ArticleOptions, type ArticleSource } from './article';
import { toDocx } from './docx';
import { toHtml, toHtmlDocument, toPlainText } from './html';
import { escapeMarkdown, toMarkdown } from './markdown';
import { crc32, unzipStored, zip } from './zip';

/**
 * An approved text leaving for the firm's website: the same article in HTML,
 * Markdown and Word, nothing in it that a CMS would execute, and a Word file
 * that is a real Word file.
 */

const source: ArticleSource = {
  subject: 'Uzaktan kimlik tespitinde canlılık doğrulaması zorunlu',
  body: 'Ödeme kuruluşlarında görüntülü görüşmeye ek olarak canlılık doğrulaması zorunlu hâle geldi.\n\nMevcut müşteri ilişkileri kapsam dışı.',
  officialTitle: 'Ödeme Hizmetleri Yönetmeliğinde Değişiklik Yapılmasına Dair Yönetmelik',
  sourceNameTr: 'Resmî Gazete',
  officialRef: 'RG 33364',
  sourceUrl: 'https://www.resmigazete.gov.tr/eskiler/2026/09/20260904-3.htm',
  publishedAt: '2026-09-04',
  dates: [
    { kind: 'deadline', dueOn: '2027-07-01' },
    { kind: 'effective', dueOn: '2027-01-01' },
  ],
};

const options: ArticleOptions = {
  language: 'tr',
  includeSource: true,
  includeDates: true,
  includeDisclaimer: true,
  letterhead: { firmName: 'Örnek Hukuk', signature: 'Av. Örnek Kişi\n+90 212 000 00 00', logoDataUrl: null },
};

/** Every opened tag closed, in order - enough to catch a broken writer. */
function wellFormed(xml: string): boolean {
  const stack: string[] = [];
  for (const m of xml.replace(/<\?xml[^>]*\?>/g, '').matchAll(/<(\/?)([A-Za-z_][\w:.-]*)((?:\s+[^\s=>/]+="[^"]*")*)\s*(\/?)>/g)) {
    const [, closing, name, , selfClosing] = m;
    if (selfClosing) continue;
    if (closing) {
      if (stack.pop() !== name) return false;
    } else stack.push(name as string);
  }
  return stack.length === 0 && !/<(?![/?A-Za-z])/.test(xml);
}

describe('the article', () => {
  it('carries the text, its dates in order, the way to the official text, and the firm’s close', () => {
    const blocks = articleBlocks(source, options);
    expect(blocks.map((b) => b.kind)).toEqual(['title', 'meta', 'paragraph', 'paragraph', 'heading', 'list', 'source', 'note', 'signature']);
    expect(blocks[1]).toEqual({ kind: 'meta', text: 'Resmî Gazete · RG 33364 · 4 Eylül 2026' });
    expect(blocks[5]).toEqual({ kind: 'list', items: ['Yürürlük: 1 Ocak 2027', 'Son tarih: 1 Temmuz 2027'] });
    expect(blocks.at(-1)).toEqual({ kind: 'signature', lines: ['Örnek Hukuk', 'Av. Örnek Kişi', '+90 212 000 00 00'] });
  });

  it('leaves out what the lawyer switched off', () => {
    const blocks = articleBlocks(source, { ...options, includeDates: false, includeSource: false, includeDisclaimer: false, letterhead: null });
    expect(blocks.map((b) => b.kind)).toEqual(['title', 'meta', 'paragraph', 'paragraph']);
  });

  it('writes dates the way a citation does, in either language, whatever the time zone', () => {
    expect(formatDay('2027-01-01', 'tr')).toBe('1 Ocak 2027');
    expect(formatDay('2027-01-01T00:30:00+03:00', 'en')).toBe('1 January 2027');
  });

  it('puts a week together under one title, each item under its own heading', () => {
    const blocks = compilationBlocks('Haftalık Mevzuat Bülteni', 'Bu hafta öne çıkanlar.', [source, { ...source, subject: 'İkinci' }], options);
    const kinds = blocks.map((b) => b.kind);
    expect(kinds.filter((k) => k === 'title')).toHaveLength(1);
    expect(kinds.filter((k) => k === 'rule')).toHaveLength(2);
    expect(blocks.filter((b) => b.kind === 'heading').map((b) => (b.kind === 'heading' ? b.text : ''))).toEqual([source.subject, 'İkinci']);
    // Signature and note once, at the end - not after every item.
    expect(kinds.filter((k) => k === 'signature')).toHaveLength(1);
  });

  it('names files the way a media library accepts', () => {
    expect(fileNameFor('Uzaktan kimlik tespitinde canlılık doğrulaması: zorunlu!', 'docx')).toBe(
      'uzaktan-kimlik-tespitinde-canlilik-dogrulamasi-zorunlu.docx',
    );
    expect(fileNameFor('???', 'md')).toBe('mevzuat.md');
    expect(fileNameFor('Haftalık Mevzuat Bülteni · 7–13 Eylül 2026', 'docx')).toBe('haftalik-mevzuat-bulteni-7-13-eylul-2026.docx');
  });
});

describe('HTML for a website editor', () => {
  it('is semantic and unstyled, so the site’s own look applies', () => {
    const html = toHtml(articleBlocks(source, options), { includeTitle: false });
    expect(html).not.toContain('<h1>');
    expect(html).not.toMatch(/style=/);
    expect(html).toContain('<h2>Önemli tarihler</h2>');
    expect(html).toContain('<a href="https://www.resmigazete.gov.tr/eskiler/2026/09/20260904-3.htm" rel="noopener">');
    expect(html).toContain('<p><em>Bu yazı genel bilgilendirme amaçlıdır; hukuki görüş niteliği taşımaz.</em></p>');
    expect(toHtmlDocument(articleBlocks(source, options), 'tr')).toContain('<h1>Uzaktan kimlik');
  });

  it('carries no markup from a summary and no script from a link', () => {
    const hostile = { ...source, subject: '<img src=x onerror=alert(1)>', body: 'a <script>b</script>', sourceUrl: 'javascript:alert(1)' };
    const html = toHtml(articleBlocks(hostile, options), { includeTitle: true });
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img');
    expect(html).not.toContain('javascript:');
  });

  it('has a plain-text form for editors that refuse HTML', () => {
    const text = toPlainText(articleBlocks(source, options), { includeTitle: false });
    expect(text).toContain('• Yürürlük: 1 Ocak 2027');
    expect(text).toContain('— https://www.resmigazete.gov.tr/');
  });
});

describe('Markdown', () => {
  it('escapes what would otherwise become a heading, a list or emphasis', () => {
    expect(escapeMarkdown('1. madde')).toBe('1\\. madde');
    expect(escapeMarkdown('# başlık')).toBe('\\# başlık');
    expect(escapeMarkdown('%5 *yıllık*')).toBe('%5 \\*yıllık\\*');
  });

  it('writes the article with a working link', () => {
    const md = toMarkdown(articleBlocks(source, options));
    expect(md.startsWith('# Uzaktan kimlik tespitinde canlılık doğrulaması zorunlu\n')).toBe(true);
    expect(md).toContain('- Yürürlük: 1 Ocak 2027');
    expect(md).toContain('](<https://www.resmigazete.gov.tr/eskiler/2026/09/20260904-3.htm>)');
    expect(md).toContain('Örnek Hukuk  \nAv. Örnek Kişi');
  });
});

describe('the zip underneath', () => {
  it('computes the standard CRC-32', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
  });

  it('reads back what it wrote', () => {
    const archive = zip([
      { name: 'a.txt', data: new TextEncoder().encode('merhaba') },
      { name: 'klasör/b.txt', data: new Uint8Array([0, 1, 2]) },
    ]);
    const files = unzipStored(archive);
    expect(new TextDecoder().decode(files.get('a.txt'))).toBe('merhaba');
    expect([...(files.get('klasör/b.txt') ?? [])]).toEqual([0, 1, 2]);
  });
});

/** A 300×100 PNG's first bytes: enough for the header to be read. */
function tinyPng(): string {
  const bytes = new Uint8Array(33);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52], 0);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, 300);
  view.setUint32(20, 100);
  return `data:image/png;base64,${btoa(String.fromCharCode(...bytes))}`;
}

describe('the Word file', () => {
  it('is a package Word opens: every part present, every part well formed', () => {
    const files = unzipStored(toDocx(articleBlocks(source, options), { accent: '#1f4e79', letterhead: options.letterhead }));
    expect([...files.keys()].sort()).toEqual([
      '[Content_Types].xml',
      '_rels/.rels',
      'word/_rels/document.xml.rels',
      'word/document.xml',
      'word/header1.xml',
      'word/styles.xml',
    ]);
    for (const [name, data] of files) {
      expect(wellFormed(new TextDecoder().decode(data)), name).toBe(true);
    }
  });

  it('keeps the text, links the source, and escapes what would break the XML', () => {
    const hostile = { ...source, body: 'Tutar < 100 & "oran" > %5' };
    const files = unzipStored(toDocx(articleBlocks(hostile, options), { accent: '#1f4e79', letterhead: null }));
    const doc = new TextDecoder().decode(files.get('word/document.xml'));
    expect(doc).toContain('Tutar &lt; 100 &amp; &quot;oran&quot; &gt; %5');
    const rels = new TextDecoder().decode(files.get('word/_rels/document.xml.rels'));
    expect(rels).toContain('Target="https://www.resmigazete.gov.tr/eskiler/2026/09/20260904-3.htm" TargetMode="External"');
    expect(doc).toContain('<w:hyperlink r:id="rIdLink1"');
    // No letterhead on this device: no header part, and no reference to one.
    expect(files.has('word/header1.xml')).toBe(false);
    expect(doc).not.toContain('headerReference');
  });

  it('puts the logo from this device into the header, sized for a letterhead', () => {
    const letterhead = { firmName: 'Örnek Hukuk', signature: '', logoDataUrl: tinyPng() };
    const files = unzipStored(toDocx(articleBlocks(source, options), { accent: '#1f4e79', letterhead }));
    expect(files.has('word/media/logo.png')).toBe(true);
    const header = new TextDecoder().decode(files.get('word/header1.xml'));
    // 1.4 cm tall, three times as wide: 504000 × 1512000 EMU.
    expect(header).toContain('<wp:extent cx="1512000" cy="504000"/>');
    expect(header).toContain('Örnek Hukuk');
    expect(new TextDecoder().decode(files.get('word/_rels/header1.xml.rels'))).toContain('Target="media/logo.png"');
  });

  it('ignores a colour that is not one', () => {
    const files = unzipStored(toDocx(articleBlocks(source, options), { accent: 'red"/><w:x', letterhead: null }));
    expect(new TextDecoder().decode(files.get('word/styles.xml'))).toContain('w:val="1a1a1a"');
  });
});
