import { Section, SectionHead } from './Section';
import { Reveal } from '@/components/ui/Reveal';
import { SOURCES, LIVE_SOURCE_COUNT, TOTAL_SOURCE_COUNT } from '@/lib/product';

/**
 * The catalogue, with the live ones marked as live.
 *
 * The tempting version of this section says "23 kurum" in large type and moves
 * on. Two adapters are written; the rest are catalogued and paused. A lawyer is
 * a professional reader of fine print and will find that out in the first week,
 * so it is said here, in the same size as everything else.
 *
 * It is also not a weak claim. Resmî Gazete carries most of what is published
 * in Turkey, and saying which two work is a stronger signal than a number
 * nobody can check.
 */
export function Sources() {
  const live = SOURCES.filter((s) => s.live);
  const planned = SOURCES.filter((s) => !s.live);

  return (
    <Section id="kaynaklar" tone="ink" className="border-t border-white/6">
      <div className="grid grid-cols-1 gap-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] lg:gap-20">
        <SectionHead
          index={4}
          eyebrow="Kaynaklar"
          title={
            <>
              {TOTAL_SOURCE_COUNT} kurumluk katalog.
              <br />
              <span className="seal-text">{LIVE_SOURCE_COUNT}’si bugün canlı.</span>
            </>
          }
          lede="Hangi kaynağın çalıştığını saklamıyoruz. Resmî Gazete Türkiye’de yayımlananın büyük kısmını zaten taşıyor; geri kalan kurumlar katalogda duruyor ve adaptörü yazıldıkça açılıyor."
        />

        <div>
          {/* Live: given the weight. */}
          <Reveal>
            <p className="eyebrow mb-4 text-text-on-ink-muted">Şu an taranıyor</p>
          </Reveal>

          <div className="grid gap-3 sm:grid-cols-2">
            {live.map((source, i) => (
              <Reveal key={source.domain} delay={i * 90}>
                <div className="glass-sweep group relative overflow-hidden rounded-card border border-seal-500/25 bg-gradient-to-br from-seal-900/25 to-ink-850/70 p-5 transition-all duration-500 hover:border-seal-500/45">
                  <div className="flex items-center gap-2.5">
                    <span className="relative flex h-1.5 w-1.5">
                      <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-seal-400 opacity-70" />
                      <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-seal-500" />
                    </span>
                    <span className="eyebrow text-seal-300">canlı</span>
                  </div>
                  <h3 className="mt-3 text-[16px] font-semibold text-text-on-ink">{source.nameTr}</h3>
                  <p className="cite mt-1 text-text-on-ink-muted">{source.domain}</p>
                </div>
              </Reveal>
            ))}
          </div>

          {/* Planned: present, honest, and quiet. */}
          <Reveal delay={150}>
            <p className="eyebrow mt-10 mb-4 text-text-on-ink-muted">Katalogda, sırada</p>
          </Reveal>

          <Reveal delay={200}>
            <ul className="flex flex-wrap gap-2">
              {planned.map((source) => (
                <li
                  key={source.domain}
                  className="rounded-full border border-white/8 px-3 py-1.5 text-[12.5px] text-text-on-ink-muted transition-colors duration-300 hover:border-white/18 hover:text-text-on-ink"
                  title={source.domain}
                >
                  {source.nameTr}
                </li>
              ))}
            </ul>
          </Reveal>

          <Reveal delay={260}>
            <p className="mt-8 flex items-start gap-3 rounded-card border border-white/8 bg-ink-850/50 p-5 text-[13.5px] leading-[1.7] text-text-on-ink-muted">
              <span aria-hidden className="mt-0.5 text-seal-500">⚖</span>
              <span>
                Kurumların sitelerini nazikçe okuruz: yayın penceresi dışında taramayız,{' '}
                <span className="cite text-text-on-ink">robots.txt</span>’ye uyarız, her isteği
                kayda geçeririz. Bir kurum “durun” derse aynı iş günü içinde dururuz.
              </span>
            </p>
          </Reveal>
        </div>
      </div>
    </Section>
  );
}
