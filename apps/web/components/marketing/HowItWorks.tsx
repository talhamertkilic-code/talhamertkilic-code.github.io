import { Section, SectionHead } from './Section';
import { Reveal } from '@/components/ui/Reveal';

/**
 * The pipeline, in four steps, on paper.
 *
 * Light ground here for a reason beyond variety: this is the section a
 * prospect reads closely, and a long explanatory passage is easier on paper
 * than on black. The switch also breaks a dark page into chapters.
 *
 * Step four is the one that sells. Everything before it is machinery; the
 * product's actual promise is that nothing leaves the building without a
 * lawyer's name on it.
 */

const STEPS = [
  {
    n: '01',
    title: 'Nazikçe okuruz',
    body: 'Kaynağın yayın saatini öğrenir, yalnızca o pencerede tararız. Alan adı başına tek istek, aralarda en az beş saniye. Kurum “yavaşla” derse yavaşlarız.',
    detail: 'robots.txt’ye uyulur · her istek kayda geçer',
  },
  {
    n: '02',
    title: 'Ayırırız',
    body: 'Gelen her belge sınıflandırılır: kimi ilgilendiriyor, hangi konu, ne kadar acil, takip ettiğiniz bir kanuna dokunuyor mu. İhale ve personel ilanları gibi kimseyi ilgilendirmeyen kısımlar daha model görmeden elenir.',
    detail: 'takip listeniz · yatırımcı / girişimci ayrımı',
  },
  {
    n: '03',
    title: 'Özetleriz',
    body: 'Sekiz ayrı biçimde. Her özetteki alıntı, kaynak metinle karşılaştırılır; doğrulanmayan bir özet üretime hiç çıkmaz.',
    detail: 'alıntı doğrulaması zorunlu',
  },
  {
    n: '04',
    title: 'Siz onaylarsınız',
    body: 'Taslak, alıcı listesiyle birlikte önünüze gelir. Onayınız hem metni hem listeyi kapsar — liste onaydan sonra değişirse gönderim kendiliğinden durur.',
    detail: 'onaysız hiçbir e-posta çıkmaz',
    accent: true,
  },
];

export function HowItWorks() {
  return (
    <Section id="nasil" tone="paper">
      <SectionHead
        index={3}
        tone="paper"
        eyebrow="Nasıl çalışır"
        title={
          <>
            Dört adım. Sonuncusu <span className="seal-text">sizde</span>.
          </>
        }
        lede="Baştan sona otomatik bir sistem değil — kasten. Makine bulur, ayırır ve yazar; imzayı atan hukukçudur."
      />

      <div className="mt-16 grid grid-cols-1 gap-px overflow-hidden rounded-card border border-black/8 bg-black/8 sm:grid-cols-2 lg:grid-cols-4">
        {STEPS.map((step, i) => (
          <Reveal key={step.n} delay={i * 110} variant="print">
            <article
              className={`group relative flex h-full flex-col bg-paper-50 p-7 transition-colors duration-500 hover:bg-white ${
                step.accent ? 'ring-1 ring-inset ring-seal-500/25' : ''
              }`}
            >
              <div className="flex items-center gap-3">
                <span
                  className={`rail-number ${step.accent ? 'text-seal-600' : 'text-text-on-paper-muted'}`}
                >
                  {step.n}
                </span>
                <span
                  aria-hidden
                  className={`h-px flex-1 origin-left transition-transform duration-700 group-hover:scale-x-100 ${
                    step.accent ? 'bg-seal-500/40 scale-x-100' : 'bg-black/12 scale-x-75'
                  }`}
                />
              </div>

              <h3 className="display mt-5 text-[22px] leading-[1.2] text-text-on-paper">
                {step.title}
              </h3>
              <p className="mt-3 flex-1 text-[14.5px] leading-[1.7] text-text-on-paper-muted">
                {step.body}
              </p>

              <p
                className={`cite mt-6 border-t pt-4 ${
                  step.accent
                    ? 'border-seal-500/20 text-seal-600'
                    : 'border-black/8 text-text-on-paper-muted'
                }`}
              >
                {step.detail}
              </p>
            </article>
          </Reveal>
        ))}
      </div>
    </Section>
  );
}
