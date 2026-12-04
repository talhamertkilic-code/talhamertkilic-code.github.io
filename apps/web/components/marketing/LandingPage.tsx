import { Nav } from './Nav';
import { Hero } from './Hero';
import { Stakes } from './Stakes';
import { HowItWorks } from './HowItWorks';
import { Workday } from './Workday';
import { Sources } from './Sources';
import { Styles } from './Styles';
import { Trust } from './Trust';
import { Pricing } from './Pricing';
import { Faq } from './Faq';
import { Closing } from './Closing';
import { copyFor } from '@/lib/copy';
import { comparisonText } from '@/lib/copy/comparison';
import { faqText, navText, planCards, pricingText } from '@/lib/copy/props';
import type { Locale } from '@/lib/i18n';

/**
 * The landing page, in one of three languages.
 *
 * One composition rather than one page per language: the sections, their
 * order and the §-rail that numbers them are the argument being made, and
 * three copies of it would be three arguments within a month.
 *
 * The wrapper carries `lang`. Only a root layout may set it on `<html>`, and
 * that one is Turkish for the whole app; tagging the subtree is what makes a
 * screen reader read an English page in English rather than with Turkish
 * vowels. Language targeting for search engines is the `alternates.languages`
 * pair in each page's metadata, which is what a crawler actually reads.
 */
export function LandingPage({ locale }: { locale: Locale }) {
  const copy = copyFor(locale);

  return (
    <div lang={locale}>
      <Nav text={navText(copy)} locale={locale} translated />
      <main id="icerik">
        <Hero copy={copy} locale={locale} />
        <Stakes copy={copy} />
        <HowItWorks copy={copy} />
        <Workday copy={copy} />
        <Sources copy={copy} locale={locale} />
        <Styles copy={copy} />
        <Trust copy={copy} />
        <Pricing
          text={pricingText(copy)}
          plans={planCards(copy)}
          comparison={comparisonText(copy)}
        />
        <Faq text={faqText(copy)} />
      </main>
      <Closing copy={copy} locale={locale} />
    </div>
  );
}
