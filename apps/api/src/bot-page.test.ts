import { describe, expect, it, vi } from 'vitest';
import type { Database } from '@mr/db';
import { botPage, type BotPageDeps } from './bot-page.js';

/**
 * The page an institution reads before deciding whether to block us.
 *
 * Its whole value is that everything on it is true, so the tests are about
 * truthfulness rather than layout: the numbers must come from the running
 * system, the identity must match what we actually send, and the stop
 * instruction must be a real address.
 */

const sources = [
  { name_tr: 'Resmî Gazete', domain: 'resmigazete.gov.tr', daily_request_budget: 40 },
  { name_tr: 'Mevzuat Bilgi Sistemi', domain: 'mevzuat.gov.tr', daily_request_budget: 20 },
];

function deps(over: Partial<BotPageDeps> = {}, rows: unknown[] = sources): BotPageDeps {
  return {
    db: { execute: vi.fn().mockResolvedValue(rows) } as unknown as Database,
    contactEmail: 'info@ornek.test',
    infoUrl: 'https://ornek.test/bot',
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/141.0.0.0 Safari/537.36',
    minDelayMs: 5000,
    maxConcurrencyPerDomain: 1,
    ...over,
  };
}

describe('the crawler identity page', () => {
  it('answers, which is the whole point', async () => {
    const page = await botPage(deps());

    expect(page.status).toBe(200);
    expect(page.contentType).toContain('text/html');
    expect(page.body).toContain('<html lang="tr"');
  });

  /**
   * The one thing an IT unit needs in order to act: an address that reaches a
   * person, spelled the same way as the From header on every request.
   */
  it('gives the same address we put in the From header', async () => {
    const page = await botPage(deps({ contactEmail: 'birisi@ornek.test' }));

    expect(page.body).toContain('birisi@ornek.test');
    expect(page.body).toContain('mailto:birisi@ornek.test');
  });

  /**
   * Printed exactly, so the reader can match it against their own log and be
   * sure they are looking at the right crawler's page.
   */
  it('prints the X-Crawler-Info value it is given', async () => {
    const page = await botPage(deps({ infoUrl: 'https://baska.test/bot' }));

    expect(page.body).toContain('X-Crawler-Info: https://baska.test/bot');
  });

  /**
   * The page must not describe a crawler we are not. These numbers are the ones
   * the fetcher enforces, passed in rather than written down, so changing the
   * rate changes the page.
   */
  it('states the rate it is given, not a remembered one', async () => {
    const page = await botPage(deps({ minDelayMs: 12_000, maxConcurrencyPerDomain: 2 }));

    expect(page.body).toContain('12 saniye');
    expect(page.body).toContain('<strong>2</strong>');
  });

  it('lists the sources it is actually crawling, with their budgets', async () => {
    const page = await botPage(deps());

    expect(page.body).toContain('Resmî Gazete');
    expect(page.body).toContain('resmigazete.gov.tr');
    expect(page.body).toContain('günde en fazla 40 istek');
  });

  /**
   * Saying "we crawl these" when the table is empty would be the page lying in
   * the safest-sounding direction.
   */
  it('says so plainly when nothing is being crawled', async () => {
    const page = await botPage(deps({}, []));

    expect(page.body).toContain('hiçbir kaynak taranmıyor');
    expect(page.body).not.toContain('resmigazete.gov.tr');
  });

  /**
   * The disclosure that makes the rest of it honest. Our User-Agent is a plain
   * browser string, and a page that quietly omitted that while asking to be
   * trusted would be worth less than no page.
   */
  it('publishes the User-Agent and why it does not name us', async () => {
    const page = await botPage(deps());

    expect(page.body).toContain('Chrome/141.0.0.0');
    expect(page.body).toContain('From');
    // The reason, in the open: a WAF that drops "bot" would drop our identity too.
    expect(page.body).toContain('gizlenmek için yapmıyoruz');
  });

  /**
   * Two promises the crawler's own behaviour decides, both checked against it
   * on 2026-09-19. The page said a failing domain was left alone for 24 hours;
   * the half-open breaker (20260918170000) probes after 30 minutes, so the page
   * now says that. And it says nothing is requested between midnight and six,
   * which was true of scheduling but not of requests until 20260919160000 put
   * the rule on the lease.
   */
  it('describes the breaker the crawler actually has, and keeps the night', async () => {
    const page = await botPage(deps());

    expect(page.body).not.toContain('24 saat</strong> tamamen');
    expect(page.body).toContain('<strong>tek bir</strong> deneme isteği');
    expect(page.body).toContain('en fazla 6 saatte bir');
    expect(page.body).toContain('gece 00:00–06:00 arası hiç istek yapmayız');
    // Internal names stay in the source, not in a page anybody can view.
    expect(page.body).not.toMatch(/app\.[a-z_]+|<!--/);
  });

  /** A stop request that is not answerable is not an offer. */
  it('says how to make it stop, and how fast', async () => {
    const page = await botPage(deps());

    expect(page.body).toContain('Durmamızı istiyorsanız');
    expect(page.body).toContain('aynı iş günü');
  });

  /**
   * A name arriving from the database goes into HTML. Institution names carry
   * quotes and ampersands, and one of them ends up on a page we ask to be
   * trusted.
   */
  it('escapes what it takes from the database', async () => {
    const page = await botPage(
      deps({}, [{ name_tr: '<script>x</script>&"', domain: 'a.test', daily_request_budget: 1 }]),
    );

    expect(page.body).not.toContain('<script>x</script>');
    expect(page.body).toContain('&lt;script&gt;');
  });
});
