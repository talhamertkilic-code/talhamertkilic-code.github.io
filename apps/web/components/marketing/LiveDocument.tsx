'use client';

/**
 * The hero's product proof: one real document moving through the pipeline.
 *
 * Deliberately not an illustration of a product. The document, its Gazette
 * number, the pipeline stages and the summary style are the ones the system
 * actually produces - which means this panel is the cheapest honest screenshot
 * available, and it stays true as long as the product does.
 *
 * It plays once on load and then settles. A hero that loops forever competes
 * with the headline it is meant to support.
 */

const STAGES = [
  { label: 'Çekildi', meta: '169 ms · 200' },
  { label: 'Sınıflandırıldı', meta: 'yatırımcı · vergi' },
  { label: 'Özetlendi', meta: 'flaş bülten · alıntı doğrulandı' },
  { label: 'Onay bekliyor', meta: 'hukukçuda' },
];

export function LiveDocument() {
  return (
    <div className="relative">
      {/* A second sheet behind, tilted - the sense of a stack rather than a slide. */}
      <div
        aria-hidden
        className="absolute inset-x-5 -top-3 bottom-3 -z-10 rounded-[18px] border border-white/6 bg-ink-850/70"
        style={{ transform: 'rotate(-1.4deg)' }}
      />

      <article className="glass-sweep relative overflow-hidden rounded-[18px] border border-white/10 bg-gradient-to-b from-ink-800/95 to-ink-850/95 shadow-[0_30px_80px_-30px_rgba(0,0,0,0.9)] backdrop-blur-sm">
        {/* seal edge */}
        <div aria-hidden className="seal-gradient h-[3px] w-full" />

        {/* ------------------------------ header ----------------------------- */}
        <header className="flex items-start justify-between gap-4 border-b border-white/8 px-5 py-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="relative flex h-1.5 w-1.5">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-seal-400 opacity-70" />
                <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-seal-500" />
              </span>
              <span className="eyebrow text-text-on-ink-muted">Resmî Gazete</span>
            </div>
            <p className="cite mt-1.5 text-text-on-ink-muted">RG 33364 · 04.09.2026</p>
          </div>
          <span className="cite shrink-0 rounded-full border border-seal-500/30 bg-seal-900/40 px-2.5 py-1 text-seal-300">
            YÖNETMELİK
          </span>
        </header>

        {/* ------------------------------- body ------------------------------ */}
        <div className="px-5 py-5">
          <h3
            className="display anim-rise text-[19px] leading-[1.28] text-text-on-ink"
            style={{ animationDelay: '760ms' }}
          >
            Ödeme Hizmetleri ve Elektronik Para İhracı Yönetmeliğinde Değişiklik
          </h3>

          {/* Pipeline. Each stage lights in sequence. */}
          <ol className="mt-5 space-y-0">
            {STAGES.map((stage, i) => {
              const last = i === STAGES.length - 1;
              return (
                <li
                  key={stage.label}
                  className="anim-rise relative flex items-center gap-3 py-[7px]"
                  style={{ animationDelay: `${900 + i * 170}ms` }}
                >
                  {/* connector */}
                  {!last && (
                    <span
                      aria-hidden
                      className="absolute left-[7px] top-[26px] h-[14px] w-px bg-white/12"
                    />
                  )}
                  <span
                    className={`flex h-[15px] w-[15px] shrink-0 items-center justify-center rounded-full border ${
                      last
                        ? 'border-seal-500 bg-seal-500/15'
                        : 'border-verdict-500/70 bg-verdict-500/15'
                    }`}
                  >
                    {last ? (
                      <span className="h-[5px] w-[5px] rounded-full bg-seal-400" />
                    ) : (
                      <svg width="8" height="8" viewBox="0 0 8 8" fill="none" aria-hidden>
                        <path d="M1.5 4.2 3.1 5.8 6.5 2.4" stroke="#4ade9f" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    )}
                  </span>
                  <span className={`text-[13.5px] ${last ? 'text-text-on-ink' : 'text-text-on-ink-muted'}`}>
                    {stage.label}
                  </span>
                  <span className="cite ml-auto text-text-on-ink-muted/70">{stage.meta}</span>
                </li>
              );
            })}
          </ol>

          {/* The summary the lawyer would actually read. */}
          <div
            className="anim-rise mt-5 rounded-xl border border-white/8 bg-ink-900/60 p-4"
            style={{ animationDelay: '1620ms' }}
          >
            <div className="mb-2.5 flex items-center justify-between gap-3">
              <span className="eyebrow text-seal-400">Flaş Bülten</span>
              <span className="cite text-text-on-ink-muted/70">62 kelime</span>
            </div>
            <p className="text-[13.5px] leading-[1.68] text-text-on-ink-muted">
              Uzaktan kimlik tespitinde <span className="text-text-on-ink">canlılık doğrulaması</span>{' '}
              zorunlu hâle geldi. Ödeme kuruluşları ve e-para kuruluşları için geçiş süresi{' '}
              <span className="cite text-text-on-ink">01.01.2027</span>. Mevcut sözleşmelerin
              yenilenmesi gerekmiyor; yeni müşteri kabul akışları güncellenmeli.
            </p>
          </div>

          {/* Targeting: the gate that decides who this reaches. */}
          <div
            className="anim-rise mt-4 flex flex-wrap items-center gap-2"
            style={{ animationDelay: '1760ms' }}
          >
            <span className="cite text-text-on-ink-muted/70">Hedeflendi:</span>
            <span className="cite rounded-full border border-white/12 bg-white/[0.04] px-2.5 py-1 text-text-on-ink">
              4 yatırımcı müvekkil
            </span>
            <span className="cite rounded-full border border-white/8 px-2.5 py-1 text-text-on-ink-muted/60 line-through">
              girişimci
            </span>
          </div>
        </div>

        {/* ------------------------------ footer ----------------------------- */}
        <footer
          className="anim-rise flex items-center gap-2.5 border-t border-white/8 bg-ink-900/40 px-5 py-3.5"
          style={{ animationDelay: '1880ms' }}
        >
          <button
            type="button"
            tabIndex={-1}
            aria-hidden
            className="seal-gradient rounded-full px-4 py-2 text-[12.5px] font-semibold text-white"
            style={{ animation: 'pulse-ring 2.8s var(--ease-rise) 2.4s 3' }}
          >
            Onayla ve gönder
          </button>
          <span className="cite text-text-on-ink-muted/70">
            Onaysız hiçbir e-posta çıkmaz
          </span>
        </footer>
      </article>
    </div>
  );
}
