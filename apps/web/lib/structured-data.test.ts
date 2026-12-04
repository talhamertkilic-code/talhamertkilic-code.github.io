import { describe, expect, it } from 'vitest';
import { LOCALES } from './i18n';
import { PLANS } from './product';
import { landingJsonLd, pageJsonLd, serialise } from './structured-data';
import { copyFor } from './copy';
import { GUIDES } from './guides';

/**
 * Structured data that disagrees with the page is worse than none: a search
 * engine treats the difference as a reason to distrust the rest of it, and an
 * answer engine quotes the wrong figure at a lawyer. So what is pinned here is
 * that the graph is built from the page's own sources rather than written twice.
 */
describe('what the page tells a machine', () => {
  const graphFor = (locale: (typeof LOCALES)[number]) =>
    JSON.parse(landingJsonLd(locale)) as { '@graph': Record<string, unknown>[] };

  it('describes the firm, the site, the product and the questions, in every language', () => {
    for (const locale of LOCALES) {
      const types = graphFor(locale)['@graph'].map((node) => node['@type']);
      expect(types).toEqual(['Organization', 'WebSite', 'SoftwareApplication', 'FAQPage']);
    }
  });

  it('prices the offers exactly as the cards print them, VAT included', () => {
    const application = graphFor('tr')['@graph'].find((n) => n['@type'] === 'SoftwareApplication');
    const offers = application?.['offers'] as { name: string; price: string; priceSpecification: Record<string, unknown> }[];

    // Partner is quoted, so it has no offer: an offer with no price is not one.
    expect(offers.map((o) => o.name)).toEqual(['Solo', 'Büro']);
    for (const offer of offers) {
      const plan = PLANS.find((p) => p.nameTr === offer.name);
      expect(offer.price).toBe(String((plan?.monthlyMinor ?? 0) / 100));
      expect(offer.priceSpecification['valueAddedTaxIncluded']).toBe(true);
      expect(offer.priceSpecification['priceCurrency']).toBe('TRY');
    }
  });

  it('quotes the answers the page gives, not a second copy of them', () => {
    const faq = graphFor('tr')['@graph'].find((n) => n['@type'] === 'FAQPage');
    const questions = (faq?.['mainEntity'] as { name: string; acceptedAnswer: { text: string } }[]);
    const copy = copyFor('tr').faq.items(22, 4);

    expect(questions).toHaveLength(copy.length);
    expect(questions[0]?.name).toBe(copy[0]?.q);
    // The page's emphasis marks are styling; the machine gets the sentence.
    expect(JSON.stringify(questions)).not.toContain('*');
  });

  /** JSON inside a `<script>` is HTML first: an unescaped `<` ends the element. */
  it('cannot end the script element it sits in', () => {
    expect(serialise({ note: '</script><img src=x onerror=alert(1)>' })).not.toContain('<');
    for (const locale of LOCALES) expect(landingJsonLd(locale)).not.toContain('<');
  });
});

/**
 * The inner pages - the legal texts and the guides - carry a different graph:
 * where they sit, when they changed, and, for a guide, the questions it
 * answers. The rule pinned here is the one that keeps the markup honest: a
 * question in the JSON-LD has to be a question printed on the page, and the
 * page passes the same array to both.
 */
describe('what an inner page tells a machine', () => {
  const parse = (json: string) => JSON.parse(json) as { '@graph': Record<string, unknown>[] };

  it('places the page under the site, with a trail that ends on itself', () => {
    const graph = parse(
      pageJsonLd({
        path: '/yasal/kvkk-aydinlatma',
        title: 'KVKK Aydınlatma Metni',
        trail: [{ name: 'Yasal', path: '/yasal' }],
        updatedAt: '2026-09-19',
      }),
    )['@graph'];

    expect(graph.map((node) => node['@type'])).toEqual(['Organization', 'WebPage', 'BreadcrumbList']);

    const page = graph[1] as Record<string, unknown>;
    expect(page['url']).toBe('https://mevzudar.com/yasal/kvkk-aydinlatma');
    expect(page['dateModified']).toBe('2026-09-19');

    const trail = (graph[2] as { itemListElement: { name: string; item?: string }[] }).itemListElement;
    expect(trail.map((step) => step.name)).toEqual(['Ana sayfa', 'Yasal', 'KVKK Aydınlatma Metni']);
    // The page itself is the end of the trail and carries no link.
    expect(trail[trail.length - 1]?.item).toBeUndefined();
  });

  it('adds the questions only when the page prints them', () => {
    const without = parse(pageJsonLd({ path: '/guvenlik', title: 'Güvenlik' }))['@graph'];
    expect(without.map((node) => node['@type'])).not.toContain('FAQPage');

    const asked = [{ q: 'Mevzuat takibi nedir?', a: 'Değişiklikleri *yayımlandığı gün* öğrenmektir.' }];
    const graph = parse(
      pageJsonLd({ path: '/mevzuat-takibi', title: 'Mevzuat takibi nedir?', faq: asked }),
    )['@graph'];

    const faq = graph.find((node) => node['@type'] === 'FAQPage') as Record<string, unknown>;
    const questions = faq['mainEntity'] as { name: string; acceptedAnswer: { text: string } }[];
    expect(questions).toHaveLength(1);
    expect(questions[0]?.name).toBe(asked[0]?.q);
    // The marks are how the page draws, not part of what is said.
    expect(questions[0]?.acceptedAnswer.text).toBe('Değişiklikleri yayımlandığı gün öğrenmektir.');
    expect(faq['isPartOf']).toEqual({ '@id': 'https://mevzudar.com/mevzuat-takibi#page' });
  });

  it('escapes an inner page the same way', () => {
    expect(pageJsonLd({ path: '/x', title: '</script><img src=x>' })).not.toContain('<');
  });
});

/**
 * A guide nothing links to is a guide nothing finds. The list is what the
 * footer, the sitemap and llms.txt all read, so the only thing worth pinning
 * is that every entry is complete and points somewhere of our own.
 */
describe('the guides', () => {
  it('each have an address of their own and a line that describes them', () => {
    expect(GUIDES.length).toBeGreaterThan(0);
    for (const guide of GUIDES) {
      expect(guide.href).toMatch(/^\/[a-z0-9-]+$/);
      expect(guide.navLabel.length).toBeGreaterThan(3);
      expect(guide.summary.length).toBeGreaterThan(40);
    }
    expect(new Set(GUIDES.map((g) => g.href)).size).toBe(GUIDES.length);
  });
});
