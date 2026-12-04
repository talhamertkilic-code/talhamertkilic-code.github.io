import { describe, expect, it } from 'vitest';
import { CATALOGUE } from '../catalogue.generated';
import { LOCALES, type Locale } from '../i18n';
import { CAPABILITIES, MICROSOFT_SENDING_AVAILABLE, PLANS, PLAN_COMPARISON, SOURCES, SUMMARY_STYLES } from '../product';
import { FEATURE_COPY } from '../plan';
import { COPY, type SiteCopy } from './index';

/**
 * The three dictionaries, held level.
 *
 * TypeScript already refuses a key the Turkish dictionary has and another
 * lacks - `SiteCopy` is `typeof tr`. What it cannot see is the data-shaped
 * half: a source added to the catalogue, a capability added to `product.ts`,
 * a comparison row given a new key. Each of those widens a `Record<string, …>`
 * that the compiler is happy to leave half-filled, and the page then prints
 * an empty line, or the Turkish name, to a reader who asked for English.
 *
 * So everything the site reads by key is checked here for every language.
 */

const localeEntries: [Locale, SiteCopy][] = LOCALES.map((locale) => [locale, COPY[locale]]);

describe.each(localeEntries)('the %s dictionary', (locale, copy) => {
  it('names and describes every catalogued source', () => {
    for (const source of CATALOGUE) {
      expect(copy.sources.names[source.key], `${locale}: name for ${source.key}`).toBeTruthy();
      expect(copy.sources.coverage[source.key]?.coverage, `${locale}: coverage for ${source.key}`).toBeTruthy();
    }
  });

  it('says why a source we do not read directly is not read', () => {
    // The honest reason is the whole point of listing it at all. A source the
    // Turkish page explains must not go unexplained in the other two.
    for (const source of SOURCES.filter((s) => s.noteTr)) {
      expect(copy.sources.coverage[source.key]?.note, `${locale}: note for ${source.key}`).toBeTruthy();
    }
  });

  it('carries every capability, on the card and in the table', () => {
    for (const capability of CAPABILITIES) {
      const text = copy.capabilities[capability.key];
      expect(text, `${locale}: capability ${capability.key}`).toBeDefined();
      expect(text?.name).toBeTruthy();
      expect(text?.short).toBeTruthy();
      expect(text?.body).toBeTruthy();
    }
  });

  it('carries every summary style', () => {
    for (const style of SUMMARY_STYLES) {
      const text = copy.styles.items[style.key];
      expect(text, `${locale}: style ${style.key}`).toBeDefined();
      expect(text?.name).toBeTruthy();
      expect(text?.desc).toBeTruthy();
      expect(text?.sample).toBeTruthy();
    }
  });

  it('carries every plan, with something on the card', () => {
    for (const plan of PLANS) {
      const text = copy.plans[plan.key];
      expect(text, `${locale}: plan ${plan.key}`).toBeDefined();
      expect(text.name).toBeTruthy();
      expect(text.tagline).toBeTruthy();
      expect(text.cta).toBeTruthy();
      expect(text.features.length).toBe(plan.featuresTr.length);
    }
  });

  it('labels every row of the comparison table', () => {
    const capabilityKeys = new Set(CAPABILITIES.map((c) => c.key));
    for (const group of PLAN_COMPARISON) {
      expect(copy.comparison.groups[group.key], `${locale}: group ${group.key}`).toBeTruthy();
      for (const row of group.rows) {
        // A capability's row is labelled from `capabilities`, checked above.
        if (capabilityKeys.has(row.key)) continue;
        const label = copy.comparison.rows[row.key as keyof SiteCopy['comparison']['rows']];
        expect(label, `${locale}: row ${row.key}`).toBeTruthy();
      }
    }
  });

  it('has seven day names and a rhythm for every window', () => {
    expect(copy.schedule.dayShort).toHaveLength(7);
    expect(copy.schedule.dayShort.every(Boolean)).toBe(true);
    expect(copy.schedule.rhythm(30)).toBeTruthy();
    expect(copy.schedule.rhythm(60)).toBeTruthy();
    expect(copy.schedule.rhythm(240)).toBeTruthy();
    // Four hours and one hour cannot read the same, or the catalogue lies.
    expect(copy.schedule.rhythm(60)).not.toBe(copy.schedule.rhythm(240));
  });
});

/**
 * `Rich` reads `*seal*`, `{strong}`, `[cite]`, `|` and `~` out of plain
 * strings. An unclosed mark does not throw - it prints the asterisk, which is
 * the sort of thing that reaches production because nobody reads the third
 * language's landing page.
 */
describe.each(localeEntries)('the %s marks', (locale, copy) => {
  const texts = [
    ...plainStrings(copy),
    // The sentences that carry marks are mostly functions of a number.
    copy.hero.lede(26),
    copy.pricing.title(5),
    copy.sources.title(26),
    copy.sources.lede(22, 2),
    copy.closing.text(5),
    copy.auth.plan.asideTitle(5, 'Büro'),
  ];

  it('closes every accent', () => {
    for (const text of texts) {
      expect((text.match(/\*/g) ?? []).length % 2, `${locale}: odd asterisk in "${text}"`).toBe(0);
    }
  });

  it('pairs every brace and bracket', () => {
    for (const text of texts) {
      expect((text.match(/\{/g) ?? []).length, `${locale}: braces in "${text}"`).toBe(
        (text.match(/\}/g) ?? []).length,
      );
      expect((text.match(/\[/g) ?? []).length, `${locale}: brackets in "${text}"`).toBe(
        (text.match(/\]/g) ?? []).length,
      );
    }
  });
});

/** Every string reachable in a dictionary; functions are sampled by hand above. */
function plainStrings(value: unknown, out: string[] = []): string[] {
  if (typeof value === 'string') out.push(value);
  else if (Array.isArray(value)) for (const item of value) plainStrings(item, out);
  else if (value && typeof value === 'object') for (const item of Object.values(value)) plainStrings(item, out);
  return out;
}

/**
 * Outlook / Microsoft 365 sending, said only as far as it is true.
 *
 * Built and tested, not offered yet (`MICROSOFT_SENDING_AVAILABLE`, product.ts):
 * the app registration waits for an account the firm owns. Until then a page
 * that names it has to say it is coming - in all three languages, on the cards,
 * in the table and in the answers. The day the switch flips, this fails on
 * every "yakında" still standing, which is the list of sentences to rewrite.
 */
describe('Microsoft sending, as the switch says', () => {
  const SOON = /yakında|coming soon|folgt in Kürze/i;
  const NAMES_IT = /Microsoft[ -]365/;

  function everyString(value: unknown, out: string[] = []): string[] {
    if (typeof value === 'string') out.push(value);
    else if (typeof value === 'function') {
      try {
        everyString((value as (...args: number[]) => unknown)(22, 4), out);
      } catch {
        // A sentence that needs other arguments has none of these names in it.
      }
    } else if (Array.isArray(value)) for (const item of value) everyString(item, out);
    else if (value && typeof value === 'object') for (const item of Object.values(value)) everyString(item, out);
    return out;
  }

  const sentences = [
    ...everyString(COPY),
    ...everyString(PLANS),
    ...everyString(CAPABILITIES),
    ...everyString(PLAN_COMPARISON),
    ...everyString(FEATURE_COPY),
  ].filter((s) => NAMES_IT.test(s));

  it('finds the sentences it is about', () => {
    expect(sentences.length).toBeGreaterThan(0);
  });

  it(MICROSOFT_SENDING_AVAILABLE ? 'no longer calls it coming' : 'calls it coming wherever it is named', () => {
    for (const sentence of sentences) {
      expect(SOON.test(sentence), sentence).toBe(!MICROSOFT_SENDING_AVAILABLE);
    }
  });
});
