import { Section, SectionHead } from './Section';
import { Reveal } from '@/components/ui/Reveal';

/**
 * The guarantees, stated as rules rather than as adjectives.
 *
 * "Güvenli" and "KVKK uyumlu" are what every competitor writes. What a lawyer
 * can actually evaluate is a rule: nothing sends without approval, approval
 * covers the recipient list, no client data reaches the model. Each of these is
 * enforced in the database rather than in a policy document, which is the part
 * worth saying.
 */

const RULES = [
  {
    n: '01',
    title: 'Onaysız hiçbir e-posta gitmez',
    body: 'Bu bir ayar değil, veritabanı kuralı. Onaylanmamış bir taslak için gönderim kaydı oluşturulamaz — uygulama hata yapsa bile.',
    tag: 'veritabanında zorunlu',
  },
  {
    n: '02',
    title: 'Onay, alıcı listesini de kapsar',
    body: 'Onayladığınız an liste mühürlenir. Sonradan birisi eklenirse gönderim durur ve yeniden onayınızı ister. Adınızın altına görmediğiniz bir liste konmaz.',
    tag: 'liste değişirse gönderim durur',
  },
  {
    n: '03',
    title: 'Müvekkil verisi yapay zekâya gitmez',
    body: 'Modele giden tek şey kamuya açık mevzuat metnidir. Müvekkilinizin e-posta adresi yalnızca gönderim anında, bizim tarafımızda iletiye eklenir.',
    tag: 'kırmızı çizgi',
  },
  {
    n: '04',
    title: 'Her cümlenin kaynağı var',
    body: 'Özetteki alıntılar kaynak metinle karşılaştırılır. Doğrulanamayan bir alıntı varsa o özet üretime hiç çıkmaz — düzeltilmez, yayımlanmaz.',
    tag: 'alıntı doğrulaması',
  },
  {
    n: '05',
    title: 'Büro büroyu göremez',
    body: 'Kiracı ayrımı satır düzeyinde veritabanında uygulanır. Uygulama katmanında bir hata, başka bir büronun müvekkil listesini açığa çıkaramaz.',
    tag: 'satır düzeyi güvenlik',
  },
  {
    n: '06',
    title: 'Yalnızca gerekeni tutarız',
    body: 'Müvekkilden e-posta adresi, segment ve sabit listelerden seçilen profil etiketleri; adını bile tutmayız. Sizden de büro adı, adres ya da fatura bilgisi istemeyiz. Tutulmayan veri çalınamaz.',
    tag: 'KVKK · ETK',
  },
  {
    n: '07',
    title: 'Bir kaynak susarsa ilk biz fark ederiz',
    body: 'Her kaynağın yayın ritmini ölçeriz; beklenenden uzun susan, bizi reddeden ya da sayfası bozulan bir kaynak ekibimizin telefonuna alarm olarak düşer. Resmî Gazete’nin ikinci bir okuma yolu da vardır.',
    tag: 'sessiz arıza yok',
  },
  {
    n: '08',
    title: 'Sitenize biz dokunmayız',
    body: 'Onayladığınız yazıyı web siteniz ya da Word için tarayıcınızda hazırlarız; yayımlamayı siz yaparsınız. Site şifrenizi istemeyiz, antetiniz ve logonuz sunucumuza gelmez.',
    tag: 'erişim istemeyiz',
  },
];

export function Trust() {
  return (
    <Section id="guven" tone="paper">
      <div className="grid grid-cols-1 gap-14 lg:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)] lg:gap-20">
        <div className="lg:sticky lg:top-28 lg:self-start">
          <SectionHead
            index={7}
            tone="paper"
            eyebrow="Güvenlik ve uyum"
            title={
              <>
                Söz değil, <span className="seal-text">kural</span>.
              </>
            }
            lede="Aşağıdakiler pazarlama cümlesi değil; sistemin çalışma biçimi. Çoğu veritabanı seviyesinde zorunlu kılınmıştır, yani bir yazılım hatası bile onları esnetemez."
          />

          <Reveal delay={220}>
            <a
              href="/bot"
              className="mt-8 inline-flex items-center gap-2 border-b border-seal-500/40 pb-0.5 text-[14px] text-text-on-paper transition-colors duration-300 hover:border-seal-500"
            >
              Tarayıcımız hakkında
              <span aria-hidden>→</span>
            </a>
          </Reveal>
        </div>

        <div className="grid grid-cols-1 gap-px overflow-hidden rounded-card border border-black/8 bg-black/8 sm:grid-cols-2">
          {RULES.map((rule, i) => (
            <Reveal key={rule.n} delay={i * 80}>
              <article className="group h-full bg-paper-50 p-6 transition-colors duration-500 hover:bg-white sm:p-7">
                <div className="flex items-start justify-between gap-3">
                  <span className="rail-number text-text-on-paper-muted">{rule.n}</span>
                  <span className="cite rounded-full border border-seal-500/25 bg-seal-500/[0.06] px-2.5 py-1 text-seal-600">
                    {rule.tag}
                  </span>
                </div>
                <h3 className="display mt-4 text-[19px] leading-[1.24] text-text-on-paper">
                  {rule.title}
                </h3>
                <p className="mt-2.5 text-[14px] leading-[1.7] text-text-on-paper-muted">
                  {rule.body}
                </p>
              </article>
            </Reveal>
          ))}
        </div>
      </div>
    </Section>
  );
}
