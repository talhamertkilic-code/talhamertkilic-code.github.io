import { describe, expect, it } from 'vitest';
import { LOCALES } from './i18n';
import { PLANS } from './product';
import { landingJsonLd, serialise } from './structured-data';
import { copyFor } from './copy';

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
