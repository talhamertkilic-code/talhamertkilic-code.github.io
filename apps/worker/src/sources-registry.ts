import {
  looksLikeKvkkKararlar,
  looksLikeSgkDuyurular,
  looksLikeSpkBultenler,
  parseKvkkKararlar,
  parseSgkDuyurular,
  parseSpkBultenler,
} from '@mr/sources';
import type { AnnouncementSourceSpec } from './announcements.js';

/**
 * The institutions that publish an announcement list we can read.
 *
 * One entry per source, and the entry is the whole adapter: the generic pass
 * supplies politeness, conditional checking, deduplication, classification,
 * summarisation and fan-out, so what is left here is genuinely just "where, and
 * how do I read it".
 *
 * A source that is in this table but `paused` in the catalogue still does not
 * run - the scheduler never queues it. Un-pausing is deliberately the last line
 * of the commit that adds its parser and its fixture, so a half-built adapter
 * cannot start talking to an institution on its own.
 */
export const ANNOUNCEMENT_SOURCES: readonly AnnouncementSourceSpec[] = [
  {
    key: 'kvkk',
    nameTr: 'Kişisel Verileri Koruma Kurumu',
    // Two lists, and a firm needs both. `İlke Kararları` bind every data
    // controller in the country - they are the ones that change what a client
    // must do. `Kurul Kararları` are decided on individual complaints and matter
    // when a client's own situation matches one. Reading only the first would
    // miss the enforcement pattern; only the second, the rules.
    indexes: [
      { url: 'https://www.kvkk.gov.tr/Icerik/7201/ilke-kararlari', labelTr: 'İlke Kararları' },
      { url: 'https://www.kvkk.gov.tr/Icerik/5419/kurul-kararlari', labelTr: 'Kurul Kararları' },
    ],
    parse: parseKvkkKararlar,
    looksLikeIndex: looksLikeKvkkKararlar,
  },
  {
    key: 'spk',
    nameTr: 'Sermaye Piyasası Kurulu',
    // The Board does not publish decisions one at a time: it meets, and
    // everything it decided appears together in a numbered bulletin as one PDF.
    // So one item here is a week of decisions, and the summary has to read like
    // one - which is why this source gets the bulletin list rather than the
    // announcements page, where only press notices live.
    indexes: [
      {
        url: 'https://spk.gov.tr/spk-bultenleri/2026-yili-spk-bultenleri',
        labelTr: 'SPK Bülteni',
      },
    ],
    parse: parseSpkBultenler,
    looksLikeIndex: looksLikeSpkBultenler,
  },
  {
    key: 'sgk',
    nameTr: 'Sosyal Güvenlik Kurumu',
    indexes: [{ url: 'https://sgk.gov.tr/duyuru', labelTr: 'Duyurular' }],
    parse: parseSgkDuyurular,
    looksLikeIndex: looksLikeSgkDuyurular,
  },
];

export function announcementSpecFor(key: string): AnnouncementSourceSpec | undefined {
  return ANNOUNCEMENT_SOURCES.find((spec) => spec.key === key);
}
