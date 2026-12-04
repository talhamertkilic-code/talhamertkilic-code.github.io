import { Section, SectionHead } from './Section';
import { Reveal } from '@/components/ui/Reveal';
import { SUMMARY_STYLES } from '@/lib/product';

/**
 * The eight summary styles, laid out asymmetrically.
 *
 * A tidy four-by-two grid would say "eight features" and nothing else. The
 * spans below run 7-5 / 5-7 / 4-4-4 / 12, which gives the block a rhythm and
 * lets the two styles a firm reaches for most - the one-glance bulletin and the
 * ready-to-send client letter - take the room they deserve.
 *
 * Each card carries a real fragment of what that style produces. A list of
 * style names is a menu; a list with a line of output is a demonstration.
 */

/** 12-column spans, in the order the styles are defined. */
const LAYOUT = [
  { span: 'lg:col-span-7', offset: '', size: 'lg' },
  { span: 'lg:col-span-5', offset: 'lg:mt-10', size: 'sm' },
  { span: 'lg:col-span-5', offset: '', size: 'sm' },
  { span: 'lg:col-span-7', offset: 'lg:mt-10', size: 'lg' },
  { span: 'lg:col-span-4', offset: '', size: 'sm' },
  { span: 'lg:col-span-4', offset: 'lg:mt-8', size: 'sm' },
  { span: 'lg:col-span-4', offset: 'lg:mt-16', size: 'sm' },
  { span: 'lg:col-span-12', offset: '', size: 'wide' },
] as const;

/** One real line of output per style, so the card shows rather than claims. */
const SAMPLES: Record<string, string> = {
  flash: 'Uzaktan kimlik tespitinde canlılık doğrulaması zorunlu hâle geldi. Geçiş: 01.01.2027.',
  executive: 'Değişiklik, yeni müşteri kabul akışlarını doğrudan etkiliyor; mevcut sözleşmeler yenilenmiyor…',
  action_list: '☐ Kimlik akışına canlılık adımı eklensin — BT · 01.01.2027',
  before_after: 'Eski: “görüntülü görüşme” · Yeni: “görüntülü görüşme ve canlılık doğrulaması”',
  risk_card: 'İhlal: idari para cezası. Uyum takvimi: 4 ay. Sorumlu: uyum birimi.',
  client_letter: 'Sayın Yetkili, ödeme kuruluşlarını ilgilendiren bir değişikliği bilginize sunmak isteriz…',
  faq: '“Mevcut müşterilerimizi yeniden doğrulamak zorunda mıyız?” — Hayır.',
  technical: 'm.12/3’te yapılan değişiklik, geçici m.4 ile birlikte okunmalıdır. Atıf: RG 33364.',
};

export function Styles() {
  return (
    <Section id="stiller" tone="ink" className="border-t border-white/6">
      <SectionHead
        index={6}
        eyebrow="Özet stilleri"
        title={
          <>
            Aynı değişiklik, <span className="seal-text">sekiz ayrı</span> okuyucu için.
          </>
        }
        lede="Ortağınıza yazdığınız not ile müvekkilinize yazdığınız e-posta aynı metin olamaz. Her yayının flaş bülteni geldiği anda hazırdır; diğer biçimlerden hangisini kullanacağınıza siz karar verirsiniz."
      />

      <div className="mt-16 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-12 lg:gap-5">
        {SUMMARY_STYLES.map((style, i) => {
          const layout = LAYOUT[i] ?? LAYOUT[LAYOUT.length - 1]!;
          const wide = layout.size === 'wide';
          const large = layout.size === 'lg';

          return (
            <Reveal
              key={style.key}
              delay={i * 70}
              className={`${layout.span} ${layout.offset} ${wide ? 'sm:col-span-2' : ''}`}
            >
              <article
                className={`edge-lit group relative flex h-full flex-col overflow-hidden rounded-card border border-white/8 bg-ink-850/55 transition-all duration-500 hover:border-white/18 hover:bg-ink-800/80 ${
                  wide ? 'sm:flex-row sm:items-center sm:gap-8 p-6 sm:p-8' : large ? 'p-7 sm:p-8' : 'p-6'
                }`}
              >
                <div className={wide ? 'sm:w-[38%] sm:shrink-0' : ''}>
                  <span className="rail-number text-seal-500/60">
                    {String(i + 1).padStart(2, '0')}
                  </span>
                  <h3
                    className={`display mt-3 leading-[1.18] text-text-on-ink ${
                      large || wide ? 'text-[26px]' : 'text-[20px]'
                    }`}
                  >
                    {style.nameTr}
                  </h3>
                  <p
                    className={`mt-2.5 leading-[1.68] text-text-on-ink-muted ${
                      large || wide ? 'text-[14.5px]' : 'text-[13.5px]'
                    }`}
                  >
                    {style.descTr}
                  </p>
                </div>

                {/* The sample. Set like a quoted extract, in the margin. */}
                <div
                  className={`mt-5 border-l-2 border-seal-500/35 pl-4 ${
                    wide ? 'sm:mt-0 sm:flex-1' : ''
                  }`}
                >
                  <p
                    className={`leading-[1.62] text-text-on-ink-muted/85 ${
                      large || wide ? 'text-[13.5px]' : 'text-[12.5px]'
                    }`}
                  >
                    {SAMPLES[style.key]}
                  </p>
                </div>
              </article>
            </Reveal>
          );
        })}
      </div>
    </Section>
  );
}
