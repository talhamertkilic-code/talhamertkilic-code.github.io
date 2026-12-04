import { LiveDocument } from './LiveDocument';
import { LIVE_SOURCE_COUNT } from '@/lib/product';

/**
 * The hero.
 *
 * The headline sells the outcome a lawyer actually cares about, which is not
 * "we monitor legislation" - it is that their client hears the news from them
 * rather than from a competitor. Everything else on the page supports that one
 * sentence.
 *
 * Words rise in sequence rather than the block fading in. It costs nothing (an
 * animation-delay per span) and it reads as typesetting rather than as a
 * transition, which is the register this brand wants.
 */

const HEADLINE_1 = ['Mevzuat', 'değişti.'];
const HEADLINE_2 = ['Müvekkiliniz', 'bunu'];

export function Hero() {
  return (
    <section className="grain relative isolate overflow-hidden bg-ink-900 pt-[104px] pb-20 sm:pb-28 lg:pt-[132px]">
      {/* Ambience: a seal-coloured bloom off the top-right, kept well under the
          text so it warms the ground without competing with it. */}
      <div
        aria-hidden
        className="pointer-events-none absolute -top-[22%] right-[-18%] -z-10 h-[780px] w-[780px] rounded-full opacity-[0.16] blur-[130px]"
        style={{ background: 'radial-gradient(circle, #F61B31 0%, #AD0A1A 42%, transparent 70%)' }}
      />
      <div
        aria-hidden
        className="pointer-events-none absolute bottom-[-30%] left-[-14%] -z-10 h-[620px] w-[620px] rounded-full opacity-[0.08] blur-[140px]"
        style={{ background: 'radial-gradient(circle, #F61B31 0%, transparent 68%)' }}
      />
      {/* The sheet this page is set on. */}
      <div aria-hidden className="ruled pointer-events-none absolute inset-0 -z-10 text-white opacity-[0.55]" />

      <div className="mx-auto grid max-w-[1240px] grid-cols-1 items-center gap-14 px-5 sm:px-8 lg:grid-cols-[minmax(0,1.06fr)_minmax(0,0.94fr)] lg:gap-12">
        {/* ------------------------------- copy ------------------------------ */}
        <div className="relative">
          {/* The margin marker. This rail runs the length of the page and is the
              one detail a visitor remembers. */}
          <div className="mb-7 flex items-center gap-3">
            <span className="rail-number text-seal-400">§01</span>
            <span aria-hidden className="h-px w-9 bg-seal-500/45" />
            <span className="eyebrow text-text-on-ink-muted">Hukuk Mevzuatı Platformu</span>
          </div>

          <h1 className="display text-[clamp(2.55rem,6.4vw,4.65rem)] text-text-on-ink">
            {HEADLINE_1.map((word, i) => (
              <span key={word} className="anim-rise inline-block" style={{ animationDelay: `${120 + i * 90}ms` }}>
                {word}
                {i < HEADLINE_1.length - 1 ? ' ' : ''}
              </span>
            ))}
            <br />
            {HEADLINE_2.map((word, i) => (
              <span key={word} className="anim-rise inline-block" style={{ animationDelay: `${330 + i * 90}ms` }}>
                {word}
                {' '}
              </span>
            ))}
            <span className="anim-rise seal-text inline-block" style={{ animationDelay: '510ms' }}>
              sizden
            </span>
            <span className="anim-rise inline-block" style={{ animationDelay: '600ms' }}>
              {' '}duysun.
            </span>
          </h1>

          <p
            className="anim-rise mt-7 max-w-[54ch] text-[16.5px] leading-[1.72] text-text-on-ink-muted sm:text-[17.5px]"
            style={{ animationDelay: '700ms' }}
          >
            Resmî Gazete’den Yargıtay ve Danıştay kurul kararlarına, Meclis’teki kanun tekliflerine
            kadar {LIVE_SOURCE_COUNT} kaynağı, her birinin yayın saatinde biz okuyoruz. Takip ettiğiniz kanunlara
            dokunanı ayrıca işaretliyor, sekiz ayrı biçimde özetliyor, hangi müvekkilinizi
            ilgilendirdiğini ayırıyor ve <span className="text-text-on-ink">yalnızca siz onayladıktan
            sonra</span>, büronuzun kendi e-posta hesabından gönderiyoruz.
          </p>

          <div className="anim-rise mt-9 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center" style={{ animationDelay: '820ms' }}>
            <a
              href="#fiyat"
              className="glass-sweep group relative inline-flex items-center justify-center gap-2.5 rounded-full bg-white px-6 py-3.5 text-[14.5px] font-semibold text-ink-900 transition-all duration-300 hover:-translate-y-0.5 hover:shadow-[0_14px_40px_-12px_rgba(246,27,49,0.5)]"
            >
              <span className="relative z-10">5 gün ücretsiz dene</span>
              <svg
                className="relative z-10 transition-transform duration-300 group-hover:translate-x-1"
                width="15" height="15" viewBox="0 0 15 15" fill="none" aria-hidden
              >
                <path d="M3 7.5h9m0 0L8.5 4m3.5 3.5L8.5 11" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </a>

            <a
              href="#nasil"
              className="inline-flex items-center justify-center gap-2 rounded-full border border-white/14 px-6 py-3.5 text-[14.5px] text-text-on-ink transition-all duration-300 hover:border-white/30 hover:bg-white/[0.04]"
            >
              Nasıl çalıştığını gör
            </a>
          </div>

          <p
            className="anim-rise mt-5 flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-[12.5px] text-text-on-ink-muted"
            style={{ animationDelay: '900ms' }}
          >
            {['Kart bilgisi istemiyoruz', 'Kurulum yok', 'İstediğiniz an bırakın'].map((item, i) => (
              <span key={item} className="flex items-center gap-2.5">
                {i > 0 && <span aria-hidden className="h-[3px] w-[3px] rounded-full bg-seal-500/60" />}
                {item}
              </span>
            ))}
          </p>
        </div>

        {/* ----------------------------- product ---------------------------- */}
        <div className="anim-rise relative lg:pl-4" style={{ animationDelay: '520ms' }}>
          <LiveDocument />
        </div>
      </div>
    </section>
  );
}
