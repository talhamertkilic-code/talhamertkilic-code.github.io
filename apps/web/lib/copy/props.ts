import { CONTACT, LIVE_SOURCE_COUNT, PLANS, TRIAL, VIA_GAZETTE_COUNT, formatTry, yearlyMonthlyMinor } from '../product';
import type { SiteCopy } from './index';
import type { NavText } from '@/components/marketing/Nav';
import type { FaqText } from '@/components/marketing/Faq';
import type { PlanCard, PricingText } from '@/components/marketing/Pricing';
import { GUIDES } from '@/lib/guides';
import type { Locale } from '@/lib/i18n';

/**
 * What the interactive parts of the page are given.
 *
 * A client component cannot be handed the dictionary: a function does not
 * cross the server boundary, and importing `lib/copy` into the bundle would
 * ship three languages to read one. So the sentences that take an argument are
 * resolved here, on the server, and what travels is plain strings.
 *
 * The components that only render - the hero, the sources, the trust rules -
 * take `SiteCopy` itself and need none of this.
 */

export function navText(copy: SiteCopy): NavText {
  return {
    home: copy.nav.home,
    menu: copy.nav.menu,
    openMenu: copy.nav.openMenu,
    links: copy.nav.links,
    signIn: copy.nav.signIn,
    signUp: copy.nav.signUp,
    ctaShort: copy.nav.ctaShort,
    ctaLong: copy.nav.ctaLong(TRIAL.days),
    language: copy.nav.language,
  };
}

export function faqText(copy: SiteCopy, locale: Locale): FaqText {
  return {
    eyebrow: copy.faq.eyebrow,
    title: copy.faq.title,
    lede: copy.faq.lede,
    items: copy.faq.items(LIVE_SOURCE_COUNT, VIA_GAZETTE_COUNT),
    // Turkish only: the guides are written for the Turkish query, and a link
    // out of an English page into Turkish prose is a dead end.
    ...(locale === 'tr'
      ? { guides: GUIDES.map((guide) => ({ href: guide.href, label: guide.navLabel })) }
      : {}),
  };
}

export function pricingText(copy: SiteCopy): PricingText {
  return {
    eyebrow: copy.pricing.eyebrow,
    title: copy.pricing.title(TRIAL.days),
    lede: copy.pricing.lede,
    cycleLabel: copy.pricing.cycleLabel,
    monthly: copy.pricing.monthly,
    yearly: copy.pricing.yearly,
    yearlyNote: copy.pricing.yearlyNote,
    recommended: copy.pricing.recommended,
    quote: copy.pricing.quote,
    quoteNote: copy.pricing.quoteNote,
    perMonth: copy.pricing.perMonth,
    noCard: copy.pricing.noCard,
    onboarding: copy.pricing.onboarding,
    withTeam: copy.pricing.withTeam,
    compareTitle: copy.pricing.compareTitle,
    compareLede: copy.pricing.compareLede,
    compareTabs: copy.pricing.compareTabs,
    compareFeature: copy.pricing.compareFeature,
    compareCaption: copy.pricing.compareCaption,
    compareFootnote: copy.pricing.compareFootnote,
    trialFootnote: copy.pricing.trialFootnote,
    yes: copy.pricing.yes,
    no: copy.pricing.no,
  };
}

/** Prices are formatted in Turkish thousands whatever the language: the bill is in lira. */
export function planCards(copy: SiteCopy): PlanCard[] {
  // Sign-up is a Turkish-only page, so the card points at its Turkish address
  // in every language rather than at a /en/kayit that does not exist.
  const signUp = '/kayit';
  return PLANS.map((plan) => {
    const text = copy.plans[plan.key];
    const yearlyPerMonth = yearlyMonthlyMinor(plan);
    return {
      key: plan.key,
      name: text.name,
      tagline: text.tagline,
      features: text.features,
      cta: text.cta,
      featured: plan.featured,
      monthly: plan.monthlyMinor === null ? null : formatTry(plan.monthlyMinor),
      yearlyMonthly: yearlyPerMonth === null ? null : formatTry(yearlyPerMonth),
      yearlyNote: plan.yearlyTotalMinor === null ? '' : copy.pricing.yearlyTotal(formatTry(plan.yearlyTotalMinor)),
      monthlyNote: copy.pricing.monthlyNote,
      trialDays: plan.trialDays,
      trialLabel: plan.trialDays === null ? null : copy.pricing.trialDays(plan.trialDays),
      href:
        plan.monthlyMinor === null
          ? `mailto:${CONTACT.email}?subject=${encodeURIComponent(copy.pricing.partnerMailSubject)}`
          : signUp,
      external: plan.monthlyMinor === null,
      // Solo is the lawyer alone: no seats to count, so none are named.
      seatsLabel:
        plan.seats === 1
          ? copy.pricing.seatsSolo
          : plan.seats === null
            ? copy.pricing.seatsUnlimited
            : copy.pricing.seatsUpTo(plan.seats),
    };
  });
}
