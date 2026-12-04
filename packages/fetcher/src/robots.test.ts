import { describe, expect, it } from 'vitest';
import {
  crawlDelayMs,
  looksLikeRobots,
  parseRobots,
  pathVerdict,
  robotsPath,
} from './robots.js';

/** What we send. Deliberately carries no bot name - see buildHeaders. */
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140.0.0.0 Safari/537.36';

describe('is this a robots file at all', () => {
  it('accepts a real one', () => {
    expect(looksLikeRobots('User-agent: *\nDisallow: /admin\n', 'text/plain')).toBe(true);
  });

  /**
   * The measured trap, and the reason this gate exists. On 2026-09-09
   * kvkk.gov.tr answered GET /robots.txt with 200 and its own home page:
   * 115,524 bytes of HTML. Parsed as robots it yields no rules, which is
   * indistinguishable from a file that permits everything - so the crawler would
   * record that robots.txt allowed it, and that record would be false.
   */
  it('rejects a home page served at /robots.txt with 200', () => {
    const kvkk = '<!doctype html>\n<html lang="tr">\n<head>\n<title>KVKK</title>\n</head>';

    expect(looksLikeRobots(kvkk, 'text/html; charset=UTF-8')).toBe(false);
  });

  /** rekabet.gov.tr, same day: 200, and an HTML "sayfa bulunamadı" page. */
  it('rejects an HTML error page served at /robots.txt with 200', () => {
    const rekabet = '<!DOCTYPE html><html><head><title>Rekabet Kurumu - </title></head>' +
      '<body>Hata! Üzgünüz, aradığınız sayfa bulunamadı!</body></html>';

    expect(looksLikeRobots(rekabet, 'text/html; charset=utf-8')).toBe(false);
  });

  it('rejects a plain-text body that is not a robots file', () => {
    expect(looksLikeRobots('Not Found', 'text/plain')).toBe(false);
    expect(looksLikeRobots('', 'text/plain')).toBe(false);
  });

  /**
   * Both conditions, not either. An HTML page mentioning a sitemap in its markup
   * would pass a shape-only check, and a plain-text 404 body would pass a
   * type-only one.
   */
  it('requires the content type as well as the shape', () => {
    expect(looksLikeRobots('User-agent: *\nDisallow:', 'text/html')).toBe(false);
  });

  /** A server that sends no content type still gets read, if the shape is right. */
  it('accepts a robots file served without a content type', () => {
    expect(looksLikeRobots('User-agent: *\nAllow: /', undefined)).toBe(true);
  });
});

describe("TCMB's file, as measured", () => {
  const tcmb = parseRobots('User-agent: *\nDisallow: */search+results\n');

  it('keeps us off the search results it asked us to leave alone', () => {
    expect(pathVerdict(tcmb, '/tr/search+results?q=x', UA)).toBe('disallowed');
  });

  it('leaves the rest of the site open', () => {
    expect(pathVerdict(tcmb, '/wps/wcm/connect/TR/TCMB+TR/Main+Menu/Duyurular', UA))
      .toBe('allowed');
  });

  /**
   * `*` is a wildcard, not a literal asterisk. Matching it literally would let
   * every search URL through, since none of them contains one.
   */
  it('treats the leading star as a wildcard', () => {
    expect(pathVerdict(tcmb, '/anything/search+results', UA)).toBe('disallowed');
  });
});

describe("TÜİK's file, as measured", () => {
  /**
   * Fourteen consecutive User-agent lines sharing one Allow. If a new agent line
   * started a new group, thirteen of those agents would end up in empty groups -
   * and the reading would be "TÜİK named these crawlers and said nothing to
   * them", when in fact it named them to permit them.
   */
  const tuik = parseRobots(
    [
      'User-agent: *',
      'Allow: /',
      '',
      'User-agent: GPTBot',
      'User-agent: anthropic-ai',
      'User-agent: ClaudeBot',
      'User-agent: Googlebot',
      'Allow: /',
      '',
      'Sitemap: https://veriportali.tuik.gov.tr/sitemap.xml',
    ].join('\n'),
  );

  it('groups the consecutive agent lines together', () => {
    const shared = tuik.groups.find((g) => g.agents.includes('claudebot'));

    expect(shared?.agents).toContain('googlebot');
    expect(shared?.rules).toHaveLength(1);
  });

  it('reads the sitemap, which is a file-level directive', () => {
    expect(tuik.sitemaps).toEqual(['https://veriportali.tuik.gov.tr/sitemap.xml']);
  });

  it('allows what it allows', () => {
    expect(pathVerdict(tuik, '/tr/press-releases', UA)).toBe('allowed');
  });
});

describe("mevzuat.gov.tr's file, as measured", () => {
  /**
   * A Googlebot group of 64 `Noindex:` lines and no rule about fetching. Noindex
   * is an indexing instruction, not a crawl one; treating an unknown field as a
   * Disallow would invent a prohibition the institution never wrote, and would
   * shut off a source that is working.
   */
  const mevzuat = parseRobots(
    [
      'User-agent: Googlebot',
      'Noindex:/MevzuatMetin/3.5.20059986.pdf',
      'Noindex:/MevzuatMetin/1.5.7354.pdf',
    ].join('\n'),
  );

  it('does not turn Noindex into a fetching rule', () => {
    expect(pathVerdict(mevzuat, '/MevzuatMetin/3.5.20059986.pdf', UA)).toBe('allowed');
  });

  /**
   * The file addresses Googlebot and nobody else. With no wildcard group there
   * is nothing addressed to us, and inventing one would be reading a rule that
   * was not written.
   */
  it('leaves us unaddressed when the only group names another crawler', () => {
    expect(pathVerdict(mevzuat, '/', UA)).toBe('allowed');
  });
});

describe('the rules of matching', () => {
  const file = parseRobots(
    ['User-agent: *', 'Disallow: /gizli', 'Allow: /gizli/acik', 'Disallow: /*.pdf$'].join('\n'),
  );

  it('lets the longer rule win, which is what the author expected', () => {
    expect(pathVerdict(file, '/gizli/acik/sayfa', UA)).toBe('allowed');
    expect(pathVerdict(file, '/gizli/kapali', UA)).toBe('disallowed');
  });

  it('anchors a pattern ending in $', () => {
    expect(pathVerdict(file, '/belge.pdf', UA)).toBe('disallowed');
    expect(pathVerdict(file, '/belge.pdf.html', UA)).toBe('allowed');
  });

  /**
   * A path with regex metacharacters in it must be matched as text. Otherwise a
   * URL could turn a rule into a different rule - and the Gazette's own URLs
   * carry `+` and `?` freely.
   */
  it('matches literally, so a path cannot rewrite the rule', () => {
    const dots = parseRobots('User-agent: *\nDisallow: /a.b\n');

    expect(pathVerdict(dots, '/a.b', UA)).toBe('disallowed');
    expect(pathVerdict(dots, '/axb', UA)).toBe('allowed');
  });

  /** `Disallow:` with nothing after it means "nothing is disallowed". */
  it('reads an empty Disallow as permission rather than as a ban on everything', () => {
    const open = parseRobots('User-agent: *\nDisallow:\n');

    expect(pathVerdict(open, '/anything', UA)).toBe('allowed');
  });

  it('ignores comments', () => {
    const commented = parseRobots('# a note\nUser-agent: *  # us\nDisallow: /x # why\n');

    expect(pathVerdict(commented, '/x', UA)).toBe('disallowed');
  });

  it('reads field names case-insensitively, as servers write them either way', () => {
    const shouty = parseRobots('USER-AGENT: *\nDISALLOW: /x\n');

    expect(pathVerdict(shouty, '/x', UA)).toBe('disallowed');
  });

  /**
   * A group naming us specifically wins over the wildcard, even when the
   * wildcard group is stricter. The site meant the specific one for us.
   */
  it('prefers a group that names us over the wildcard group', () => {
    const both = parseRobots(
      ['User-agent: *', 'Disallow: /', '', 'User-agent: Chrome', 'Allow: /'].join('\n'),
    );

    expect(pathVerdict(both, '/x', 'Chrome/140')).toBe('allowed');
    expect(pathVerdict(both, '/x', 'SomeoneElse/1.0')).toBe('disallowed');
  });

  it('matches the query string too, since rules are written against it', () => {
    const query = parseRobots('User-agent: *\nDisallow: /ara?q=\n');

    expect(pathVerdict(query, robotsPath('https://x.gov.tr/ara?q=test'), UA)).toBe('disallowed');
    expect(pathVerdict(query, robotsPath('https://x.gov.tr/ara'), UA)).toBe('allowed');
  });

  it('survives a file that is only noise', () => {
    expect(pathVerdict(parseRobots('hello\nworld\n'), '/x', UA)).toBe('allowed');
  });
});

describe('crawl delay', () => {
  it('reads a delay addressed to everyone', () => {
    expect(crawlDelayMs(parseRobots('User-agent: *\nCrawl-delay: 10\n'), UA)).toBe(10_000);
  });

  it('accepts a fractional delay written with a comma', () => {
    expect(crawlDelayMs(parseRobots('User-agent: *\nCrawl-delay: 1,5\n'), UA)).toBe(1500);
  });

  it('reports none when the file says nothing', () => {
    expect(crawlDelayMs(parseRobots('User-agent: *\nAllow: /\n'), UA)).toBeNull();
  });
});

describe('robotsPath', () => {
  it('takes the path and query, which is what rules are written against', () => {
    expect(robotsPath('https://www.resmigazete.gov.tr/fihrist?tarih=2026-09-09'))
      .toBe('/fihrist?tarih=2026-09-09');
  });

  it('gives the root a path', () => {
    expect(robotsPath('https://www.mevzuat.gov.tr/')).toBe('/');
  });
});
