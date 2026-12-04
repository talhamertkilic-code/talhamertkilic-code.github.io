import Link from 'next/link';
import type { Metadata } from 'next';
import { Nav } from '@/components/marketing/Nav';
import { SiteFooter } from '@/components/site/SiteFooter';
import { copyFor } from '@/lib/copy';
import { navText } from '@/lib/copy/props';

/** The legal pages are Turkish only; the bar around them is too. */
const TR = copyFor('tr');

export const metadata: Metadata = {
  title: 'Sayfa bulunamadı',
  robots: { index: false, follow: true },
};

/**
 * The 404, in the product's own vocabulary: a provision that is no longer in
 * force is "mülga". Then the three places a lost visitor most likely meant.
 */
export default function NotFound() {
  return (
    <>
      <Nav text={navText(TR)} locale="tr" />
      <main id="icerik" className="grain relative isolate overflow-hidden bg-ink-900 text-text-on-ink">
        <div aria-hidden className="ruled pointer-events-none absolute inset-0 -z-10 text-white opacity-40" />
        <div
          aria-hidden
          className="pointer-events-none absolute left-1/2 top-[40%] -z-10 h-[520px] w-[820px] -translate-x-1/2 -translate-y-1/2 opacity-[0.14] blur-[120px]"
          style={{ background: 'radial-gradient(ellipse, #F61B31 0%, #AD0A1A 45%, transparent 72%)' }}
        />

        <div className="mx-auto flex min-h-[78vh] max-w-[1240px] flex-col justify-center px-5 pb-20 pt-[140px] sm:px-8">
          <div className="mb-6 flex items-center gap-3">
            <span className="rail-number text-seal-400">§404</span>
            <span aria-hidden className="h-px w-9 bg-seal-500/45" />
            <span className="eyebrow text-text-on-ink-muted">Sayfa bulunamadı</span>
          </div>

          <h1 className="display max-w-[16ch] text-[clamp(2.6rem,7vw,5rem)]">
            Bu sayfa <span className="seal-text">mülga</span>.
          </h1>
          <p className="mt-6 max-w-[54ch] text-[17px] leading-[1.72] text-text-on-ink-muted">
            Aradığınız adres kaldırılmış, taşınmış ya da hiç yayımlanmamış olabilir. Bağlantı sizi buraya
            bizim sitemizden getirdiyse bize yazın; düzeltelim.
          </p>

          <div className="mt-10 flex flex-wrap gap-3">
            <Link
              href="/"
              className="glass-sweep rounded-full bg-white px-6 py-3.5 text-[14.5px] font-semibold text-ink-900 transition-transform duration-300 hover:-translate-y-0.5"
            >
              <span className="relative z-10">Ana sayfaya dön</span>
            </Link>
            <Link
              href="/panel"
              className="rounded-full border border-white/14 px-6 py-3.5 text-[14.5px] text-text-on-ink transition-colors hover:border-white/30 hover:bg-white/[0.04]"
            >
              Panele git
            </Link>
            <Link
              href="/iletisim"
              className="rounded-full border border-white/14 px-6 py-3.5 text-[14.5px] text-text-on-ink transition-colors hover:border-white/30 hover:bg-white/[0.04]"
            >
              İletişim
            </Link>
          </div>
        </div>
      </main>
      <SiteFooter copy={TR} locale="tr" />
    </>
  );
}
