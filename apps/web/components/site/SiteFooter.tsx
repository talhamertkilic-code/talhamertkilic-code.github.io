import Link from 'next/link';
import { Logo } from '@/components/ui/Logo';
import { HomeLink } from './HomeLink';
import { CookiePreferencesButton } from '@/components/consent/CookiePreferencesButton';
import { COMPANY } from '@/lib/company';
import { ASKS_CONSENT } from '@/lib/consent';
import { CONTACT } from '@/lib/product';
import { GUIDES } from '@/lib/guides';
import { localePath, type Locale } from '@/lib/i18n';
import type { SiteCopy } from '@/lib/copy';

/**
 * The footer every public page ends on.
 *
 * The legal column is the one that earns this its own component: the terms,
 * the KVKK notice, the cookie policy and the "Çerez tercihleri" control have to
 * be reachable from every page, not only from the landing page, and a footer
 * copied into each page is a footer that drifts.
 */

export function SiteFooter({ copy, locale }: { copy: SiteCopy; locale: Locale }) {
  const linkClass = 'text-text-on-ink-muted transition-colors duration-300 hover:text-text-on-ink';
  const home = localePath(locale);
  const columns = [
    {
      title: copy.footer.product,
      // The landing page's own sections, in the language being read.
      links: copy.footer.productLinks.map((link) => ({ href: `${home}#${link.id}`, label: link.label })),
    },
    // The guides are Turkish only, so they are offered to the Turkish reader
    // only - an English page that links into Turkish prose reads as a dead end.
    ...(locale === 'tr'
      ? [{ title: 'Rehber', links: GUIDES.map((guide) => ({ href: guide.href, label: guide.navLabel })) }]
      : []),
    { title: copy.footer.company, links: copy.footer.companyLinks },
    { title: copy.footer.legal, links: copy.footer.legalLinks },
  ];

  return (
    <footer className="border-t border-white/8 bg-ink-900 py-14 text-text-on-ink">
      <div className="mx-auto max-w-[1240px] px-5 sm:px-8">
        <div className="flex flex-col gap-12 lg:flex-row lg:items-start lg:justify-between">
          <div className="max-w-[34ch]">
            <HomeLink href={home} ariaLabel={copy.nav.home} className="inline-block">
              <Logo className="h-[24px] w-auto" />
            </HomeLink>
            <p className="mt-5 text-[13.5px] leading-[1.7] text-text-on-ink-muted">
              {copy.footer.tagline}
            </p>
            <ul className="mt-6 space-y-2 text-[13.5px]">
              <li>
                <a href={`mailto:${CONTACT.email}`} className={linkClass}>
                  {CONTACT.email}
                </a>
              </li>
              <li>
                <a href={CONTACT.instagram} target="_blank" rel="noopener noreferrer" className={linkClass}>
                  Instagram
                </a>
              </li>
            </ul>
          </div>

          <div className="grid grid-cols-2 gap-10 sm:grid-cols-4 sm:gap-12">
            {columns.map((column) => (
              <nav key={column.title} aria-label={column.title}>
                <p className="eyebrow mb-4 text-text-on-ink-muted">{column.title}</p>
                <ul className="space-y-2.5 text-[13.5px]">
                  {column.links.map((link) => (
                    <li key={link.href}>
                      {/* /bot is answered by the API (apps/api/src/bot-page.ts), not by
                          a route in this app, so it is a plain page load. */}
                      {link.href === '/bot' ? (
                        <a href={link.href} className={linkClass}>
                          {link.label}
                        </a>
                      ) : (
                        <Link href={link.href} className={linkClass}>
                          {link.label}
                        </Link>
                      )}
                    </li>
                  ))}
                </ul>
                {/* The legal texts are Turkish and binding in Turkish; the other
                    two languages say so rather than implying a translation. */}
                {column.title === copy.footer.legal && copy.footer.legalNote && (
                  <p className="mt-4 max-w-[30ch] text-[12px] leading-[1.6] text-text-on-ink-muted/80">
                    {copy.footer.legalNote}
                  </p>
                )}
              </nav>
            ))}
          </div>
        </div>

        <div className="rule-seal my-10" />

        <div className="flex flex-col gap-4 text-[12.5px] text-text-on-ink-muted lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <p>
              {copy.footer.rights(new Date().getFullYear(), COMPANY.legalNameTr ?? COMPANY.brandTr)}
            </p>
            <CookiePreferencesButton className="underline-offset-4 transition-colors duration-300 hover:text-text-on-ink hover:underline">
              {/* "Preferences" only while there is something to prefer. */}
              {ASKS_CONSENT ? copy.footer.cookiePreferences : copy.cookies.titleNecessaryOnly}
            </CookiePreferencesButton>
            <Link href="/yasal/kvkk-basvuru" className="underline-offset-4 transition-colors duration-300 hover:text-text-on-ink hover:underline">
              {copy.footer.kvkkRequest}
            </Link>
          </div>
          <p className="cite">{copy.footer.disclaimer}</p>
        </div>
      </div>
    </footer>
  );
}
