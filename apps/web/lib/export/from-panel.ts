import { CALENDAR_ENTRIES } from '../calendar';
import { englishFor } from '../english';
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

/** The English article, when the approved style has an English text. */
export function englishArticleFrom(change: PublishedChange, style: string): ArticleSource | null {
  const english = englishFor(change.id, style);
  return english ? articleFrom(change, { subject: english.subject, body: english.body }) : null;
}
