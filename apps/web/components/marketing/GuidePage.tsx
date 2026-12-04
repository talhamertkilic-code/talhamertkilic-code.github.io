import Link from 'next/link';
import type { ReactNode } from 'react';
import { Nav } from '@/components/marketing/Nav';
import { SiteFooter } from '@/components/site/SiteFooter';
import { pageJsonLd } from '@/lib/structured-data';
import { copyFor } from '@/lib/copy';
import { navText } from '@/lib/copy/props';
import { TRIAL } from '@/lib/product';

/** The guides are written for the Turkish market; the bar around them is too. */
const TR = copyFor('tr');

/**
 * A page that answers one question a firm actually types.
 *
 * The landing page sells; these explain. That is not a marketing distinction,
 * it is what the two kinds of reader need: someone searching "resmî gazete
 * nasıl takip edilir" has a problem, not a shortlist, and a page that answers
 * the question before it mentions us is the one that gets read - and, more to
 * the point now, the one an answer engine quotes.
 *
 * Three things here are deliberate, and each is a measured SEO/GEO rule rather
 * than a preference:
 *
 * - **The answer comes first.** A short, complete answer sits above the fold,
 *   before any context or selling. Generative engines lift the first passage
 *   that stands on its own; a page that builds to its answer in paragraph nine
 *   gets summarised from someone else's paragraph one.
 * - **The questions in the markup are the questions on the page.** The FAQ is
 *   rendered from the same array the JSON-LD is built from, so the two cannot
 *   drift - and structured data that describes text the visitor never sees is
 *   treated as manipulation by every engine that checks.
 * - **Every claim is checkable.** Counts come from the catalogue, prices from
 *   `PLANS`. A guide that overstates what the product does is the fastest way
 *   to stop being cited, because the first reader who checks is a lawyer.
 */

export interface GuideSection {
  id: string;
  title: string;
  content: ReactNode;
}

export interface GuideQuestion {
  q: string;
  /** Plain text: it is both the visible answer and the one a machine reads. */
  a: string;
}

export function GuidePage({
  path,
  title,
  description,
  eyebrow,
  answer,
  updatedAt,
  sections,
  questions,
  related,
}: {
  /** This page's own address - the breadcrumb, the canonical and the markup all use it. */
  path: string;
  /** The `<h1>`, which is also the question the page is for. */
  title: string;
  description: string;
  eyebrow: string;
  /** The answer, whole, before anything else. Two or three sentences. */
  answer: ReactNode;
  updatedAt: string;
  sections: readonly GuideSection[];
  questions: readonly GuideQuestion[];
  related?: readonly { href: string; label: string }[];
}) {
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: pageJsonLd({
            path,
            title,
            description,
            updatedAt,
            faq: questions,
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
              <span>{eyebrow}</span>
            </nav>
            <h1 className="display max-w-[24ch] text-[clamp(2.1rem,4.6vw,3.3rem)]">{title}</h1>

            {/* The answer, before the selling. */}
            <div className="mt-6 max-w-[70ch] rounded-card border border-white/10 bg-ink-850/60 p-5 sm:p-6">
              <p className="eyebrow mb-2 text-text-on-ink-muted">Kısa cevap</p>
              <div className="space-y-3 text-[16px] leading-[1.72] text-text-on-ink">{answer}</div>
            </div>

            <p className="cite mt-6 text-text-on-ink-muted">son güncelleme {formatDate(updatedAt)}</p>
          </div>
        </header>

        <div className="bg-paper-100 text-text-on-paper [color-scheme:light]">
          <div className="mx-auto grid max-w-[1240px] grid-cols-1 gap-10 px-5 py-14 sm:px-8 lg:grid-cols-[250px_minmax(0,1fr)] lg:gap-16 lg:py-20">
            <aside className="lg:sticky lg:top-24 lg:self-start">
              <p className="eyebrow mb-3 text-text-on-paper-muted">İçindekiler</p>
              <ol className="space-y-1.5 border-l border-black/10 text-[13px]">
                {[...sections, { id: 'sorular', title: 'Sık sorulan sorular' }].map((section, i) => (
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

              {related && related.length > 0 && (
                <div className="mt-8">
                  <p className="eyebrow mb-3 text-text-on-paper-muted">Devamı</p>
                  <ul className="space-y-2 text-[13px]">
                    {related.map((item) => (
                      <li key={item.href}>
                        <Link href={item.href} className="text-text-on-paper underline underline-offset-4">
                          {item.label}
                        </Link>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </aside>

            <article className="min-w-0 max-w-[74ch]">
              <div className="legal-prose">
                {sections.map((section) => (
                  <section key={section.id} id={section.id} className="scroll-mt-24">
                    <h2>{section.title}</h2>
                    {section.content}
                  </section>
                ))}

                <section id="sorular" className="scroll-mt-24">
                  <h2>Sık sorulan sorular</h2>
                  <dl>
                    {questions.map((item) => (
                      <div key={item.q} className="mt-5 first:mt-0">
                        <dt className="text-[1rem] font-semibold">{item.q}</dt>
                        <dd className="mt-1">{item.a}</dd>
                      </div>
                    ))}
                  </dl>
                </section>
              </div>

              <aside className="mt-14 rounded-card border border-black/10 bg-white p-6">
                <p className="text-[15.5px] leading-[1.72] text-text-on-paper">
                  Mevzudar bu işi her gün yapar: kurumları kendi yayın saatlerinde okur, değişeni hukukçunun
                  diliyle özetler ve — siz onayladıktan sonra — müvekkilinize büronuzun adına yazar.
                </p>
                <p className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 text-[14px]">
                  <Link
                    href="/kayit"
                    className="rounded-full bg-ink-900 px-5 py-2.5 font-semibold text-text-on-ink transition-colors hover:bg-ink-850"
                  >
                    {TRIAL.days} gün ücretsiz deneyin
                  </Link>
                  <Link href="/#kaynaklar" className="text-text-on-paper underline underline-offset-4">
                    Takip edilen kurumlar
                  </Link>
                  <Link href="/#fiyat" className="text-text-on-paper underline underline-offset-4">
                    Paketler ve fiyatlar
                  </Link>
                </p>
              </aside>
            </article>
          </div>
        </div>
      </main>
      <SiteFooter copy={TR} locale="tr" />
    </>
  );
}

function formatDate(iso: string): string {
  return new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' }).format(
    new Date(`${iso}T12:00:00Z`),
  );
}
