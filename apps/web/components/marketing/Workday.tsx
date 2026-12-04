import { Section, SectionHead } from './Section';
import { Reveal } from '@/components/ui/Reveal';
import { CAPABILITIES, type Capability } from '@/lib/product';

/**
 * Two desks: the lawyer on their own, and the firm.
 *
 * Asked for in so many words (2026-09-14): a lawyer working alone should read
 * this and think "I would use this every morning", and a firm should think
 * "this takes real work off us". So the section is split by who is reading
 * rather than by feature, and every line on it is something the panel does -
 * read from `CAPABILITIES`, which the pricing table reads too.
 *
 * The firm's desk sits lower and carries the seal's edge. Two equal columns
 * would read as a comparison; the offset reads as a second chapter, which is
 * what a firm's desk is - the lawyer's morning, then the client's inbox.
 */

const DESKS = [
  {
    key: 'solo',
    eyebrow: 'Tek başınıza',
    title: (
      <>
        Her sabah, sizin için <span className="seal-text">ayıklanmış</span> bir gündem.
      </>
    ),
    lede: 'Ne değişti, hangisi sizi ilgilendiriyor, hangi tarih yaklaşıyor — okumaya başlamadan bilirsiniz. Kendi sitenizin yazısı da onayladığınız metinden çıkar.',
    plans: 'Solo, Büro ve Partner’da',
  },
  {
    key: 'buro',
    eyebrow: 'Büronuzla',
    title: (
      <>
        Müvekkil bülteni bir iş değil, <span className="seal-text">bir onay</span>.
      </>
    ),
    lede: 'Doğru müvekkile, büronuzun kendi adresinden, sizin onayınızla. Hazırlığı ekip yapar, imzayı avukat atar; gerisini sistem hatırlar.',
    plans: 'Büro ve Partner’da',
  },
] as const;

export function Workday() {
  return (
    <Section id="ozellikler" tone="ink" className="border-t border-white/6">
      <SectionHead
        index={4}
        eyebrow="Her gün"
        title={
          <>
            Sizin yerinize okur, ayıklar, hazırlar.
            <br className="hidden sm:block" /> <span className="seal-text">İmza sizde kalır.</span>
          </>
        }
        lede="Mevzudar bir arşiv değil, her sabah açtığınız bir masa. Tek başınıza çalışıyorsanız gündeminizi ayıklar; bir büronuz varsa müvekkil bültenini onaya hazır getirir."
      />

      <div className="mt-16 grid grid-cols-1 gap-6 lg:grid-cols-2 lg:gap-8">
        {DESKS.map((desk, d) => {
          const items = CAPABILITIES.filter((c) => c.desk === desk.key);
          const firm = desk.key === 'buro';
          return (
            <Reveal key={desk.key} delay={d * 140} className={firm ? 'lg:mt-24' : ''}>
              <article
                className={`edge-lit relative h-full overflow-hidden rounded-[18px] border ${
                  firm
                    ? 'border-seal-500/30 bg-gradient-to-b from-ink-800 to-ink-850 shadow-[0_30px_80px_-40px_rgba(246,27,49,0.5)]'
                    : 'border-white/10 bg-ink-850/60'
                }`}
              >
                <header className="border-b border-white/8 p-7 sm:p-9">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <p className="eyebrow text-text-on-ink-muted">{desk.eyebrow}</p>
                    <span
                      className={`cite rounded-full px-2.5 py-1 ${
                        firm
                          ? 'bg-seal-500 font-medium text-white'
                          : 'border border-white/15 text-text-on-ink-muted'
                      }`}
                    >
                      {desk.plans}
                    </span>
                  </div>
                  <h3 className="display mt-5 text-[clamp(1.55rem,2.6vw,2.05rem)] leading-[1.16] text-text-on-ink">
                    {desk.title}
                  </h3>
                  <p className="mt-4 max-w-[52ch] text-[14.5px] leading-[1.72] text-text-on-ink-muted">
                    {desk.lede}
                  </p>
                </header>

                <ol className="divide-y divide-white/[0.07]">
                  {items.map((item, i) => (
                    <DeskItem key={item.key} item={item} n={i + 1} firm={firm} />
                  ))}
                </ol>
              </article>
            </Reveal>
          );
        })}
      </div>
    </Section>
  );
}

function DeskItem({ item, n, firm }: { item: Capability; n: number; firm: boolean }) {
  return (
    <li className="group relative px-7 py-5 transition-colors duration-500 hover:bg-white/[0.025] sm:px-9">
      {/* The margin rule: drawn in on hover, like a pen down the page. */}
      <span
        aria-hidden
        className={`absolute inset-y-0 left-0 w-[2px] origin-top scale-y-0 transition-transform duration-500 group-hover:scale-y-100 ${
          firm ? 'bg-seal-500' : 'bg-seal-500/70'
        }`}
      />
      <div className="flex items-baseline gap-4">
        <span className="rail-number shrink-0 text-seal-500/70">{String(n).padStart(2, '0')}</span>
        <div className="min-w-0">
          <h4 className="text-[15.5px] font-semibold leading-snug text-text-on-ink">{shortName(item)}</h4>
          <p className="mt-1.5 text-[13.5px] leading-[1.68] text-text-on-ink-muted">{item.bodyTr}</p>
        </div>
      </div>
    </li>
  );
}

/**
 * The desk shows a short name; the comparison table the full one. "Web siteniz
 * ve Word için dışa aktarma, haftalık derleme" is right in a table row and a
 * mouthful as a heading.
 */
const SHORT: Record<string, string> = {
  early: 'Yasalaşmadan önce',
  publish: 'Sitenizde yayımlayın',
  'first-day': 'İlk gün dolu',
  'own-mailbox': 'Kendi adresinizden',
  targeting: 'Doğru müvekkile',
  import: 'Excel ile toplu yükleme',
  cadence: 'Haftalık bülten',
  identity: 'Büronuzun rengi',
  languages: 'Üç dilde özet',
  'client-languages': 'Müvekkilin dilinde',
  team: 'Ekip: asistan hazırlar, avukat onaylar',
};

function shortName(item: Capability): string {
  return SHORT[item.key] ?? item.nameTr;
}
