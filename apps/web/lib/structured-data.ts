import { COPY, copyFor } from './copy';
import { LOCALE_TAG, localePath, type Locale } from './i18n';
import { CONTACT, LIVE_SOURCE_COUNT, PLANS, VIA_GAZETTE_COUNT } from './product';
import { SITE_URL } from './site';

/**
 * What the page says, in the form a machine reads it.
 *
 * Two readers, one description. A search engine uses it for the panel it draws
 * beside a result; an answer engine - ChatGPT, Perplexity, Gemini, the AI
 * summary above Google's results - uses it to decide what this product *is*
 * and whether to cite it. Those engines do not rank pages, they quote sources,
 * and a page that states its facts in a parseable form is the one they quote.
 *
 * Every value here is read from the same place the visible page reads it: the
 * prices from `PLANS`, the questions from the locale's own copy, the source
 * count from the catalogue. A block of JSON-LD maintained by hand would drift
 * from the page within a month, and structured data that contradicts the page
 * is worse than none - Google treats it as a reason to distrust the rest.
 */

interface JsonLdNode {
  '@type': string;
  [key: string]: unknown;
}

/** The firm behind the product: who to believe, and where else it appears. */
function organisation(): JsonLdNode {
  return {
    '@type': 'Organization',
    '@id': `${SITE_URL}/#organization`,
    name: 'Mevzudar',
    url: SITE_URL,
    logo: `${SITE_URL}/icon.png`,
    email: CONTACT.email,
    sameAs: [CONTACT.instagram],
    areaServed: { '@type': 'Country', name: 'Türkiye' },
    knowsLanguage: ['tr', 'en', 'de'],
  };
}

function website(locale: Locale): JsonLdNode {
  return {
    '@type': 'WebSite',
    '@id': `${SITE_URL}/#website`,
    name: 'Mevzudar',
    url: `${SITE_URL}${localePath(locale)}`,
    inLanguage: LOCALE_TAG[locale],
    publisher: { '@id': `${SITE_URL}/#organization` },
  };
}

/**
 * The product and what it costs.
 *
 * Prices are VAT-inclusive, in lira, exactly as the card prints them - a figure
 * here that differs from the one on the page is the fastest way to lose a rich
 * result. Partner carries no offer: it is quoted, and an offer with no price is
 * not an offer.
 */
function application(locale: Locale): JsonLdNode {
  const copy = copyFor(locale);
  const offers = PLANS.filter((plan) => plan.monthlyMinor !== null).map((plan) => ({
    '@type': 'Offer',
    name: plan.nameTr,
    price: String((plan.monthlyMinor ?? 0) / 100),
    priceCurrency: 'TRY',
    priceSpecification: {
      '@type': 'UnitPriceSpecification',
      price: String((plan.monthlyMinor ?? 0) / 100),
      priceCurrency: 'TRY',
      valueAddedTaxIncluded: true,
      unitCode: 'MON',
      billingIncrement: 1,
    },
    url: `${SITE_URL}${localePath(locale)}#paketler`,
    availability: 'https://schema.org/InStock',
  }));

  return {
    '@type': 'SoftwareApplication',
    '@id': `${SITE_URL}/#application`,
    name: 'Mevzudar',
    applicationCategory: 'BusinessApplication',
    applicationSubCategory: 'LegalTech',
    operatingSystem: 'Web',
    url: `${SITE_URL}${localePath(locale)}`,
    description: copy.meta.description,
    inLanguage: LOCALE_TAG[locale],
    provider: { '@id': `${SITE_URL}/#organization` },
    offers,
    featureList: [
      `${LIVE_SOURCE_COUNT} kurum`,
      `${VIA_GAZETTE_COUNT} kurum Resmî Gazete üzerinden`,
      'Resmî Gazete, Yargıtay, Danıştay, TBMM',
      'Uyum takvimi (ICS)',
      'KVKK: müvekkil adı tutulmaz',
    ],
  };
}

/**
 * The questions the page already answers, where an answer engine can lift them.
 *
 * Read from the locale's own FAQ rather than written again here: the answer a
 * machine quotes and the answer a lawyer reads have to be the same sentence.
 * The emphasis markers the page uses (`*word*`) are stripped - they are how the
 * page draws, not part of what is said.
 */
function faq(locale: Locale): JsonLdNode | null {
  const items = copyFor(locale).faq.items(LIVE_SOURCE_COUNT, VIA_GAZETTE_COUNT);
  if (items.length === 0) return null;

  return {
    '@type': 'FAQPage',
    '@id': `${SITE_URL}${localePath(locale)}#faq`,
    inLanguage: LOCALE_TAG[locale],
    mainEntity: items.map((item) => ({
      '@type': 'Question',
      name: plain(item.q),
      acceptedAnswer: { '@type': 'Answer', text: plain(item.a) },
    })),
  };
}

/** The page's own markup, minus the marks: `*vurgu*` is styling, not meaning. */
function plain(text: string): string {
  return text.replace(/\*([^*]+)\*/g, '$1').replace(/\s+/g, ' ').trim();
}

/**
 * One graph per page rather than four scripts: the nodes reference each other by
 * `@id`, and a crawler that reads them together understands that the offers, the
 * questions and the organisation describe one thing.
 */
export function landingJsonLd(locale: Locale): string {
  const nodes = [organisation(), website(locale), application(locale), faq(locale)].filter(
    (node): node is JsonLdNode => node !== null,
  );
  return serialise({ '@context': 'https://schema.org', '@graph': nodes });
}

/**
 * JSON inside a `<script>` is HTML before it is JSON.
 *
 * A `<` in any value would end the script element early, and the rest of the
 * document would be parsed as markup. Escaped as `\u003c`, which is the same
 * string to a JSON reader and inert to an HTML parser. The values here are our
 * own copy today; the escape is what keeps that from mattering.
 */
export function serialise(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/[\u2028\u2029]/g, '');
}

/** Every locale's graph, for the test that keeps them honest. */
export const LOCALES_WITH_GRAPH = Object.keys(COPY) as Locale[];
