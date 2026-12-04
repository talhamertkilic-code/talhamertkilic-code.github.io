import { CALENDAR_ENTRIES } from '../calendar';
import { translationFor, type TranslationLanguage } from '../translations';
import type { PublishedChange } from '../panel-data';
import type { ArticleSource } from './article';

/**
 * An approved draft as the export reads it: the approved words, and the facts
 * about the instrument they describe. The dates are the calendar's - the ones
 * the reader found in the text - so the website article and the compliance
 * calendar can never disagree.
 */
export function articleFrom(change: PublishedChange, text: { subject: string; body: string }): ArticleSource {
  return {
    subject: text.subject,
    body: text.body,
    officialTitle: change.title,
    sourceNameTr: change.sourceNameTr,
    officialRef: change.officialRef,
    sourceUrl: change.sourceUrl,
    publishedAt: change.publishedAt,
    dates: CALENDAR_ENTRIES.filter((e) => e.changeId === change.id).map((e) => ({ kind: e.kind, dueOn: e.dueOn })),
  };
}

/** The English or German article, when the approved style has a text in that language. */
export function translatedArticleFrom(
  change: PublishedChange,
  style: string,
  language: TranslationLanguage,
): ArticleSource | null {
  const text = translationFor(change.id, style, language);
  return text ? articleFrom(change, { subject: text.subject, body: text.body }) : null;
}
