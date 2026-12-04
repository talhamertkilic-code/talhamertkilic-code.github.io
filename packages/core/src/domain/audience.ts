import { z } from 'zod';

/**
 * Who a regulatory document concerns.
 *
 * `none` is load-bearing: most of what the Official Gazette publishes on a given
 * day (appointments, tender notices) concerns nobody we serve. Documents tagged
 * `none` are dropped before the expensive summarisation step.
 */
export const audienceSchema = z.enum(['entrepreneur', 'investor', 'both', 'none']);
export type Audience = z.infer<typeof audienceSchema>;

/** Audiences a document can actually be delivered to (excludes `none`). */
export const deliverableAudienceSchema = z.enum(['entrepreneur', 'investor']);
export type DeliverableAudience = z.infer<typeof deliverableAudienceSchema>;

/**
 * Does a document tagged `documentAudience` concern a recipient in `segments`?
 *
 * This is the first gate of the targeting rule (design §7.2): an investor-only
 * document must never reach an entrepreneur-only recipient.
 */
export function audienceMatches(
  documentAudience: Audience,
  segments: readonly DeliverableAudience[],
): boolean {
  if (documentAudience === 'none') return false;
  if (segments.length === 0) return false;
  if (documentAudience === 'both') return true;
  return segments.includes(documentAudience);
}

/** Subject-matter tags, used to narrow delivery beyond the audience gate. */
export const topicSchema = z.enum([
  'tax',
  'capital_markets',
  'banking',
  'data_protection',
  'competition',
  'labour',
  'intellectual_property',
  'incentives_and_grants',
  'foreign_trade',
  'energy',
  'insurance',
  'public_procurement',
  'aml_and_fx',
  'corporate',
]);
export type Topic = z.infer<typeof topicSchema>;

/** Drives the notification channel (design §9.1), not the delivery decision. */
export const urgencySchema = z.enum(['critical', 'high', 'normal', 'info']);
export type Urgency = z.infer<typeof urgencySchema>;
