import type { Locale } from '../i18n';
import { tr, type SiteCopy } from './tr';
import { en } from './en';
import { de } from './de';

/**
 * The public site's words, by language.
 *
 * Every marketing component takes its text from here rather than holding it:
 * three languages share one layout, and a component that keeps a sentence of
 * its own is a sentence the other two cannot have.
 */

export type { SiteCopy };

export const COPY: Record<Locale, SiteCopy> = { tr, en, de };

export function copyFor(locale: Locale): SiteCopy {
  return COPY[locale];
}
