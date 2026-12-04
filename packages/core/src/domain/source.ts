import { z } from 'zod';
import { audienceSchema, topicSchema } from './audience.js';

/**
 * How we obtain a source's content, in strict order of preference (design §5.1).
 *
 * `imap`      - the institution's own newsletter, delivered to our intake mailbox.
 *               Zero scraping, zero ban risk, and it is a push channel.
 * `structured`- deterministic URL, PDF, sitemap or official API.
 * `browser`   - real Chromium. Last resort, only where the other two cannot work.
 */
export const sourceChannelSchema = z.enum(['imap', 'structured', 'browser']);
export type SourceChannel = z.infer<typeof sourceChannelSchema>;

/** Preference order. A lower number must be ruled out before using a higher one. */
export const CHANNEL_PREFERENCE: Record<SourceChannel, number> = {
  imap: 0,
  structured: 1,
  browser: 2,
};

export const sourceStatusSchema = z.enum([
  'active',
  'paused',     // temporarily off, e.g. circuit breaker tripped
  'suspended',  // kill switch: the institution asked us to stop. Never auto-clears.
]);
export type SourceStatus = z.infer<typeof sourceStatusSchema>;

/**
 * A publication window, in Europe/Istanbul local time. Seeded per source and then
 * refined from observed publication times (design §5.3), so we poll when the
 * institution actually publishes rather than around the clock.
 */
export const publicationWindowSchema = z.object({
  /** 0 = Sunday. Empty means every day. */
  daysOfWeek: z.array(z.number().int().min(0).max(6)).default([]),
  startHour: z.number().int().min(0).max(23),
  endHour: z.number().int().min(0).max(23),
});
export type PublicationWindow = z.infer<typeof publicationWindowSchema>;

export const sourceDefinitionSchema = z.object({
  /** Stable slug, e.g. `resmi-gazete`. Referenced by the adapter and the DB row. */
  key: z.string().min(1).regex(/^[a-z0-9-]+$/),
  nameTr: z.string().min(1),
  /** Registrable domain, used as the politeness bucket key. */
  domain: z.string().min(1),
  channel: sourceChannelSchema,
  defaultAudience: audienceSchema,
  topics: z.array(topicSchema).min(1),
  scheduleSeed: z.array(publicationWindowSchema).min(1),
  /** Hard ceiling on requests per day for this source. */
  dailyRequestBudget: z.number().int().positive(),
  status: sourceStatusSchema.default('active'),
  notesTr: z.string().optional(),
});
export type SourceDefinition = z.infer<typeof sourceDefinitionSchema>;
