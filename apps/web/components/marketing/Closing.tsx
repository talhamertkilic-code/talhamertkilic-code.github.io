import Link from 'next/link';
import { Reveal } from '@/components/ui/Reveal';
import { Logo } from '@/components/ui/Logo';
import { CONTACT, TRIAL } from '@/lib/product';

/**
 * The last ask, and the footer.
 *
 * The closing block is the only place on the page where the mark is shown large.
 * Holding it back until here means it lands as a signature rather than as
 * decoration, which is how a seal is meant to work.
 */
export function Closing() {
  return (
    <>
      <section className="grain relative isolate overflow-hidden border-t border-white/6 bg-ink-950 py-28 sm:py-36">
        <div
          aria-hidden
          className="pointer-events-none absolute left-1/2 top-1/2 -z-10 h-[560px] w-[860px] -translate-x-1/2 -translate-y-1/2 opacity-[0.16] blur-[120px]"
          style={{ background: 'radial-gradient(ellipse, #F61B31 0%, #AD0A1A 45%, transparent 72%)' }}
        />
        <div aria-hidden className="ruled pointer-events-none absolute inset-0 -z-10 text-white opacity-40" />

        <div className="mx-auto max-w-[1240px] px-5 text-center sm:px-8">
          <Reveal>
            <div className="anim-drift mx-auto mb-10 w-fit">
              <Logo variant="mark" className="h-[62px] w-auto" />
            </div>
          </Reveal>

          <Reveal delay={100}>
            <h2 className="display mx-auto max-w-[18ch] text-[clamp(2.2rem,5.2vw,3.8rem)] text-text-on-ink">
              Yarın sabah Resmî Gazete’yi <span className="seal-text">kim okuyacak?</span>
            </h2>
          </Reveal>

          <Reveal delay={190}>
            <p className="mx-auto mt-6 max-w-[52ch] text-[16.5px] leading-[1.72] text-text-on-ink-muted">
              {TRIAL.days} gün boyunca ücretsiz deneyin. Kart bilgisi istemiyoruz, kurulum
              gerekmiyor ve istediğiniz an bırakabilirsiniz.
            </p>
          </Reveal>

          <Reveal delay={280}>
            <div className="mt-10 flex flex-wrap items-center justify-center gap-3">
              <Link
                href="/kayit"
                className="glass-sweep group relative inline-flex items-center gap-2.5 rounded-full bg-white px-7 py-4 text-[15px] font-semibold text-ink-900 transition-all duration-300 hover:-translate-y-0.5 hover:shadow-[0_18px_50px_-14px_rgba(246,27,49,0.6)]"
              >
                <span className="relative z-10">{TRIAL.days} gün ücretsiz dene</span>
                <svg
                  className="relative z-10 transition-transform duration-300 group-hover:translate-x-1"
                  width="15" height="15" viewBox="0 0 15 15" fill="none" aria-hidden
                >
                  <path d="M3 7.5h9m0 0L8.5 4m3.5 3.5L8.5 11" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </Link>
              <a
                href={`mailto:${CONTACT.email}?subject=Mevzudar%20hakk%C4%B1nda`}
                className="inline-flex items-center rounded-full border border-white/14 px-7 py-4 text-[15px] text-text-on-ink transition-all duration-300 hover:border-white/30 hover:bg-white/[0.04]"
              >
                Bize yazın
              </a>
            </div>
          </Reveal>
        </div>
      </section>

      <footer className="border-t border-white/8 bg-ink-900 py-14">
        <div className="mx-auto max-w-[1240px] px-5 sm:px-8">
          <div className="flex flex-col gap-10 lg:flex-row lg:items-start lg:justify-between">
            <div className="max-w-[34ch]">
              <Logo className="h-[24px] w-auto" />
              <p className="mt-5 text-[13.5px] leading-[1.7] text-text-on-ink-muted">
                Türkiye mevzuatını her gün takip eder, hukukçunun okuyacağı biçimde özetler ve
                yalnızca onayınızla müvekkilinize ulaştırır.
              </p>
            </div>

            <div className="grid grid-cols-2 gap-10 sm:grid-cols-3 sm:gap-14">
              <nav>
                <p className="eyebrow mb-4 text-text-on-ink-muted">Ürün</p>
                <ul className="space-y-2.5 text-[13.5px]">
                  {[
                    { href: '#nasil', label: 'Nasıl çalışır' },
                    { href: '#kaynaklar', label: 'Kaynaklar' },
                    { href: '#stiller', label: 'Özet stilleri' },
                    { href: '#fiyat', label: 'Fiyatlandırma' },
                  ].map((l) => (
                    <li key={l.href}>
                      <a href={l.href} className="text-text-on-ink-muted transition-colors duration-300 hover:text-text-on-ink">
                        {l.label}
                      </a>
                    </li>
                  ))}
                </ul>
              </nav>

              <nav>
                <p className="eyebrow mb-4 text-text-on-ink-muted">Kurumsal</p>
                <ul className="space-y-2.5 text-[13.5px]">
                  {[
                    { href: '#guven', label: 'Güvenlik' },
                    { href: '#sss', label: 'Sık sorulanlar' },
                    { href: '/bot', label: 'Tarayıcımız' },
                  ].map((l) => (
                    <li key={l.href}>
                      <a href={l.href} className="text-text-on-ink-muted transition-colors duration-300 hover:text-text-on-ink">
                        {l.label}
                      </a>
                    </li>
                  ))}
                </ul>
              </nav>

              <nav>
                <p className="eyebrow mb-4 text-text-on-ink-muted">İletişim</p>
                <ul className="space-y-2.5 text-[13.5px]">
                  <li>
                    <a href={`mailto:${CONTACT.email}`} className="text-text-on-ink-muted transition-colors duration-300 hover:text-text-on-ink">
                      {CONTACT.email}
                    </a>
                  </li>
                  <li>
                    <a
                      href={CONTACT.instagram}
                      target="_blank"
                      rel="noreferrer"
                      className="text-text-on-ink-muted transition-colors duration-300 hover:text-text-on-ink"
                    >
                      Instagram
                    </a>
                  </li>
                </ul>
              </nav>
            </div>
          </div>

          <div className="rule-seal my-10" />

          <div className="flex flex-col gap-3 text-[12.5px] text-text-on-ink-muted sm:flex-row sm:items-center sm:justify-between">
            <p>© {new Date().getFullYear()} Mevzudar. Tüm hakları saklıdır.</p>
            <p className="cite">
              Mevzudar hukuki danışmanlık vermez; mevzuatı takip eder ve özetler.
            </p>
          </div>
        </div>
      </footer>
    </>
  );
}
