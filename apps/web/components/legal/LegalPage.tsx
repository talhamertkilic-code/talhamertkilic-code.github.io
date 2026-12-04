import Link from 'next/link';
import type { ReactNode } from 'react';
import { Nav } from '@/components/marketing/Nav';
import { SiteFooter } from '@/components/site/SiteFooter';
import { pageJsonLd } from '@/lib/structured-data';
import { COMPANY, LEGAL_REVIEW, LEGAL_UPDATED_AT, type Company } from '@/lib/company';
import { copyFor } from '@/lib/copy';
import { navText } from '@/lib/copy/props';

/** The legal pages are Turkish only; the bar around them is too. */
const TR = copyFor('tr');

/**
 * The frame every legal text is set in.
 *
 * Set like the thing it is: numbered articles down the page, a table of
 * contents that stays in view, and the version and date at the top, because
 * the first question anyone asks about terms is "which version did I agree
 * to". The prose itself is plain HTML styled once in `.legal-prose`, so a
 * lawyer editing the wording edits sentences, not class names.
 */

export interface LegalSection {
  id: string;
  title: string;
  content: ReactNode;
}

export function LegalPage({
  eyebrow = 'Yasal',
  title,
  summary,
  version,
  sections,
  aside,
  path,
  description,
}: {
  eyebrow?: string;
  title: string;
  summary: ReactNode;
  version: string;
  sections: readonly LegalSection[];
  aside?: ReactNode;
  /** This page's own address, the one its breadcrumb and its markup both use. */
  path: string;
  /** The page's own description, when it has one worth repeating to a machine. */
  description?: string | undefined;
}) {
  return (
    <>
      {/* What this page is and where it sits, for the crawler that will show a
          trail instead of a bare URL - built from the same path the breadcrumb
          above links, so the two cannot disagree. */}
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: pageJsonLd({
            path,
            title,
            ...(description ? { description } : {}),
            trail: eyebrow === 'Yasal' ? [{ name: 'Yasal', path: '/yasal' }] : [],
            updatedAt: LEGAL_UPDATED_AT,
          }),
        }}
      />
      <Nav text={navText(TR)} locale="tr" />
      <main id="icerik">
        <header className="grain relative isolate overflow-hidden bg-ink-900 pb-14 pt-[120px] text-text-on-ink sm:pb-16 sm:pt-[140px]">
          <div aria-hidden className="ruled pointer-events-none absolute inset-0 -z-10 text-white opacity-40" />
          <div
            aria-hidden
            className="pointer-events-none absolute -right-[20%] -top-[40%] -z-10 h-[520px] w-[620px] rounded-full opacity-[0.12] blur-[120px]"
            style={{ background: 'radial-gradient(circle, #F61B31 0%, #AD0A1A 45%, transparent 72%)' }}
          />
          <div className="mx-auto max-w-[1240px] px-5 sm:px-8">
            <nav aria-label="Konum" className="mb-6 flex items-center gap-2 text-[12.5px] text-text-on-ink-muted">
              <Link href="/" className="hover:text-text-on-ink">
                Ana sayfa
              </Link>
              <span aria-hidden>/</span>
              <Link href="/yasal" className="hover:text-text-on-ink">
                {eyebrow}
              </Link>
            </nav>
            <h1 className="display max-w-[22ch] text-[clamp(2.1rem,4.6vw,3.3rem)]">{title}</h1>
            <div className="mt-5 max-w-[68ch] text-[16px] leading-[1.72] text-text-on-ink-muted">{summary}</div>
            <p className="cite mt-6 text-text-on-ink-muted">
              sürüm {version} · son güncelleme {formatDate(LEGAL_UPDATED_AT)}
            </p>
          </div>
        </header>

        <div className="bg-paper-100 text-text-on-paper [color-scheme:light]">
          <div className="mx-auto grid max-w-[1240px] grid-cols-1 gap-10 px-5 py-14 sm:px-8 lg:grid-cols-[250px_minmax(0,1fr)] lg:gap-16 lg:py-20">
            <aside className="lg:sticky lg:top-24 lg:self-start">
              <p className="eyebrow mb-3 text-text-on-paper-muted">İçindekiler</p>
              <ol className="space-y-1.5 border-l border-black/10 text-[13px]">
                {sections.map((section, i) => (
                  <li key={section.id}>
                    <a
                      href={`#${section.id}`}
                      className="-ml-px flex gap-2.5 border-l border-transparent py-0.5 pl-3.5 text-text-on-paper-muted transition-colors hover:border-seal-500 hover:text-text-on-paper"
                    >
                      <span className="rail-number mt-[3px] text-[10px] text-seal-600">{String(i + 1).padStart(2, '0')}</span>
                      <span>{section.title}</span>
                    </a>
                  </li>
                ))}
              </ol>
              {aside && <div className="mt-8">{aside}</div>}
            </aside>

            <article className="min-w-0 max-w-[74ch]">
              {LEGAL_REVIEW.status === 'draft' && (
                <p className="mb-10 rounded-card border border-brass-400/40 bg-brass-400/[0.08] px-5 py-4 text-[13.5px] leading-[1.7] text-text-on-paper">
                  <span className="font-semibold">Taslak.</span> Bu metin çalışan sistemin gerçek
                  davranışından — işlenen veri alanlarından, saklama sürelerinden, hizmet sağlayıcılardan —
                  yazıldı; KVKK ve ETK alanında uzman bir hukukçunun incelemesinden sonra yürürlüğe
                  girecektir. İşaretli alanlar şirket kuruluşuyla doldurulacaktır.
                </p>
              )}

              <div className="legal-prose">
                {sections.map((section, i) => (
                  <section key={section.id} id={section.id} className="scroll-mt-24">
                    <h2>
                      <span className="rail-number mr-3 align-middle text-[11px] text-seal-600">
                        §{String(i + 1).padStart(2, '0')}
                      </span>
                      {section.title}
                    </h2>
                    {section.content}
                  </section>
                ))}
              </div>

              <p className="mt-14 border-t border-black/10 pt-6 text-[13px] leading-[1.7] text-text-on-paper-muted">
                Sorunuz mu var?{' '}
                <a href={`mailto:${COMPANY.email}`} className="text-text-on-paper underline underline-offset-4">
                  {COMPANY.email}
                </a>{' '}
                · Diğer metinler:{' '}
                <Link href="/yasal" className="text-text-on-paper underline underline-offset-4">
                  Yasal metinler
                </Link>
              </p>
            </article>
          </div>
        </div>
      </main>
      <SiteFooter copy={TR} locale="tr" />
    </>
  );
}

/** A company fact, or a visible marker where it is still missing. */
export function CompanyField({ field, label }: { field: keyof Company; label: string }) {
  const value = COMPANY[field];
  if (value) return <>{value}</>;
  return <Missing label={label} />;
}

export function Missing({ label }: { label: string }) {
  return (
    <mark className="rounded bg-brass-400/20 px-1.5 py-0.5 font-mono text-[0.82em] text-brass-500">
      [doldurulacak: {label}]
    </mark>
  );
}

/** The legal entity, as the texts name it: registered name if known, brand otherwise, with the gap shown. */
export function CompanyName() {
  return COMPANY.legalNameTr ? (
    <>{COMPANY.legalNameTr}</>
  ) : (
    <>
      {COMPANY.brandTr} (<Missing label="ticari unvan" />)
    </>
  );
}

function formatDate(iso: string): string {
  return new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' }).format(
    new Date(`${iso}T12:00:00Z`),
  );
}
