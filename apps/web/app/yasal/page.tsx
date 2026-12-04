import Link from 'next/link';
import type { Metadata } from 'next';
import { Nav } from '@/components/marketing/Nav';
import { SiteFooter } from '@/components/site/SiteFooter';
import { CookiePreferencesButton } from '@/components/consent/CookiePreferencesButton';
import { LEGAL_DOCS } from '@/lib/legal';
import { LEGAL_REVIEW, LEGAL_UPDATED_AT } from '@/lib/company';
import { pageJsonLd } from '@/lib/structured-data';
import { copyFor } from '@/lib/copy';
import { navText } from '@/lib/copy/props';

/** The legal pages are Turkish only; the bar around them is too. */
const TR = copyFor('tr');

export const metadata: Metadata = {
  title: 'Yasal metinler',
  description:
    'Mevzudar kullanım koşulları, KVKK aydınlatma metni, gizlilik ve çerez politikası, veri işleyen sözleşmesi, alt veri işleyenler ve mesafeli hizmet sözleşmesi.',
  alternates: { canonical: '/yasal' },
};

export default function LegalIndexPage() {
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: pageJsonLd({
            path: '/yasal',
            title: 'Yasal metinler',
            description: String(metadata.description),
            updatedAt: LEGAL_UPDATED_AT,
          }),
        }}
      />
      <Nav text={navText(TR)} locale="tr" />
      <main id="icerik">
        <header className="grain relative isolate overflow-hidden bg-ink-900 pb-14 pt-[120px] text-text-on-ink sm:pt-[140px]">
          <div aria-hidden className="ruled pointer-events-none absolute inset-0 -z-10 text-white opacity-40" />
          <div className="mx-auto max-w-[1240px] px-5 sm:px-8">
            <div className="mb-6 flex items-center gap-3">
              <span className="rail-number text-seal-400">§</span>
              <span aria-hidden className="h-px w-9 bg-seal-500/45" />
              <span className="eyebrow text-text-on-ink-muted">Yasal</span>
            </div>
            <h1 className="display text-[clamp(2.2rem,5vw,3.5rem)]">Yasal metinler</h1>
            <p className="mt-5 max-w-[64ch] text-[16px] leading-[1.72] text-text-on-ink-muted">
              Ne yaptığımızı, verinizle ne yaptığımızı ve ne yapmadığımızı yazılı hâle getiren metinler.
              Her biri çalışan sistemin gerçek davranışından yazıldı.
              {LEGAL_REVIEW.status === 'draft' && ' Hukuki incelemeleri sürüyor; o zamana kadar taslak olarak işaretlidir.'}
            </p>
          </div>
        </header>

        <div className="bg-paper-100 text-text-on-paper">
          <div className="mx-auto max-w-[1240px] px-5 py-14 sm:px-8 lg:py-20">
            <ul className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {LEGAL_DOCS.map((doc) => (
                <li key={doc.slug}>
                  <Link
                    href={doc.href}
                    className="group flex h-full flex-col rounded-card border border-black/8 bg-paper-50 p-6 transition-colors hover:border-black/20 hover:bg-white"
                  >
                    <span className="cite text-text-on-paper-muted">{doc.audienceTr}</span>
                    <span className="display mt-2 text-[20px] leading-[1.25]">{doc.titleTr}</span>
                    <span className="mt-2 flex-1 text-[14px] leading-[1.65] text-text-on-paper-muted">{doc.summaryTr}</span>
                    <span className="mt-4 text-[13px] text-seal-600 transition-transform group-hover:translate-x-1">Oku →</span>
                  </Link>
                </li>
              ))}
            </ul>

            <div className="mt-10 flex flex-wrap items-center gap-x-6 gap-y-3 text-[14px] text-text-on-paper-muted">
              <CookiePreferencesButton className="underline underline-offset-4 hover:text-text-on-paper" />
              <Link href="/iletisim" className="underline underline-offset-4 hover:text-text-on-paper">
                İletişim ve künye
              </Link>
              <Link href="/guvenlik" className="underline underline-offset-4 hover:text-text-on-paper">
                Güvenlik
              </Link>
            </div>
          </div>
        </div>
      </main>
      <SiteFooter copy={TR} locale="tr" />
    </>
  );
}
