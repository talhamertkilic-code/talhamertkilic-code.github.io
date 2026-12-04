import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { hmbPortalListUrl, looksLikeHmbPortalPosts, parseHmbPortalPosts } from './parse-posts.js';
import { readInlineContent } from '../inline-content.js';

function fixture(name: string): string {
  return readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url)), 'utf8');
}

describe('HMB portal API (MASAK ve Hazine ve Maliye Bakanlığı)', () => {
  const masak = fixture('masak-duyurular.json');
  const hmbBasin = fixture('hmb-basin-duyurulari.json');

  it('asks only for the fields it reads', () => {
    // Measured: the proxy honours `_fields`. A poll that asks for less is a
    // kinder poll, on a host we visit every couple of hours.
    const url = new URL(hmbPortalListUrl('https://masak.hmb.gov.tr', 'duyurular'));
    expect(url.pathname).toBe('/portal/v2/posts');
    expect(url.searchParams.get('category_name')).toBe('duyurular');
    expect(url.searchParams.get('_fields')).toBe('id,date,slug,title,content');
  });

  it('recognises a posts answer, and an empty one as a quiet fortnight', () => {
    expect(looksLikeHmbPortalPosts(masak)).toBe(true);
    // An empty category is a real answer. Treating it as a failure would open
    // the circuit breaker on a healthy host over a slow news week.
    expect(looksLikeHmbPortalPosts('[]')).toBe(true);
    expect(looksLikeHmbPortalPosts('<html><title>502 Bad Gateway</title></html>')).toBe(false);
    expect(looksLikeHmbPortalPosts('{"code":"rest_no_route"}')).toBe(false);
  });

  it('reads MASAK’s announcements with their bodies', () => {
    const items = parseHmbPortalPosts(masak, 'https://masak.hmb.gov.tr/portal/v2/posts');
    expect(items.length).toBe(10);

    const first = items[0]!;
    expect(first.title).toBe(
      'Hawala ve Benzeri Alternatif Değer Transfer Sistemleri ŞİB Rehberi Yayımlandı',
    );
    expect(first.publishedAt).toBe('2026-09-11');
    expect(first.inlineHtml).toBeDefined();
  });

  it('links to the public page, never the internal API host', () => {
    // WordPress's own `link` points at api-masak.hmb.gov.tr, which nobody should
    // be sent to. The public site links announcements as /duyuru/<slug>.
    const items = parseHmbPortalPosts(masak, 'https://masak.hmb.gov.tr/portal/v2/posts');
    for (const item of items) {
      expect(item.url).toMatch(/^https:\/\/masak\.hmb\.gov\.tr\/duyuru\/[^/]+$/);
      expect(item.url).not.toContain('api-masak');
    }
  });

  it('reads a body that is the announcement', () => {
    const [first] = parseHmbPortalPosts(masak, 'https://masak.hmb.gov.tr/');
    const inline = readInlineContent(first!.inlineHtml!, first!.url);
    expect(inline.kind).toBe('text');
    if (inline.kind === 'text') {
      expect(inline.bodyText).toContain('6493 sayılı Kanun');
    }
  });

  it('follows a post that is only a wrapper around one PDF', () => {
    // "Duyuruyu indirmek için tıklayınız." and a link: the document is the PDF.
    const items = parseHmbPortalPosts(hmbBasin, 'https://www.hmb.gov.tr/');
    const wrapper = items.find((i) => i.title.startsWith('14 Eylül 2026'))!;
    const inline = readInlineContent(wrapper.inlineHtml!, wrapper.url);
    expect(inline).toEqual({
      kind: 'attachment',
      url: expect.stringMatching(/^https:\/\/ms\.hmb\.gov\.tr\/uploads\/2026\/09\/.+\.pdf$/),
    });
  });

  it('keeps a short post that is genuinely short', () => {
    // HMB's cash realisation notice is three hundred characters of real content.
    // The page extractor's 400-character floor exists to stop navigation passing
    // for content; an API body has no navigation in it.
    const items = parseHmbPortalPosts(hmbBasin, 'https://www.hmb.gov.tr/');
    const short = items.find((i) => i.title.startsWith('Ağustos 2026 Hazine Nakit'))!;
    expect(readInlineContent(short.inlineHtml!, short.url).kind).toBe('text');
  });
});

describe('readInlineContent', () => {
  it('prefers substantial text over an annex it links to', () => {
    const body =
      '<p>' + 'Bu duyuru ile yükümlülüklerin kapsamı genişletilmiştir. '.repeat(6) + '</p>' +
      '<p><a href="/ek.pdf">Ek</a></p>';
    expect(readInlineContent(body, 'https://example.gov.tr/').kind).toBe('text');
  });

  it('refuses to guess between several attachments', () => {
    const body = '<p><a href="/a.pdf">A</a> <a href="/b.pdf">B</a></p>';
    const inline = readInlineContent(body, 'https://example.gov.tr/');
    expect(inline.kind).toBe('unreadable');
  });

  it('refuses a body with nothing in it', () => {
    expect(readInlineContent('<p>&nbsp;</p>', 'https://example.gov.tr/').kind).toBe('unreadable');
  });
});
