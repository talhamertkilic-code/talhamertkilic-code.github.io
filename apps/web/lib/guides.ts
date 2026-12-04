/**
 * The guides, in one list.
 *
 * Same rule as `legal.ts`: the footer, the sitemap and `llms.txt` all read this
 * array, so a guide cannot exist without being linked, and a link cannot point
 * at a guide that was renamed. A page nothing links to is a page no crawler
 * finds and no reader reaches.
 *
 * They are Turkish only, and deliberately so: they answer queries typed in
 * Turkish, about Turkish institutions, by people who will read the legislation
 * in Turkish. A translated guide would rank for nothing and dilute the two
 * that do.
 */
export interface Guide {
  href: string;
  /** The label a menu shows - short, and still recognisable out of context. */
  navLabel: string;
  /** One line for the plain-text summary an answer engine reads. */
  summary: string;
}

export const GUIDES: readonly Guide[] = [
  {
    href: '/mevzuat-takibi',
    navLabel: 'Mevzuat takibi nedir?',
    summary:
      'Mevzuat takibi nedir, hangi kurumlar izlenir, elle takip nerede kopar ve bir mevzuat takip programında nelere bakılır.',
  },
  {
    href: '/resmi-gazete-takibi',
    navLabel: 'Resmî Gazete takibi',
    summary:
      'Resmî Gazete ne zaman yayımlanır, mükerrer sayı nedir, otomatik takip nasıl kurulur ve Gazete tek başına neden yetmez.',
  },
];
