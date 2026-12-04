'use client';

import { useState } from 'react';
import { Section, SectionHead } from './Section';
import { Reveal } from '@/components/ui/Reveal';
import { LIVE_SOURCE_COUNT, VIA_GAZETTE_COUNT } from '@/lib/product';

/**
 * The questions a careful buyer actually asks.
 *
 * Including the two most sites leave out - what happens when the AI is wrong,
 * and who is the data controller - because a lawyer will ask them in the first
 * meeting anyway, and answering them here is worth more than another feature.
 *
 * Native <details> would be less code. It is not used because the animated
 * height and the rotation of the marker are the part that makes this section
 * feel built rather than assembled.
 */

const QA = [
  {
    q: 'Yapay zekâ yanlış özetlerse ne olur?',
    a: 'Önce şu: hiçbir özet doğrudan müvekkile gitmez. Her taslak sizin önünüze gelir, düzenleyebilir ve onaylamadan gönderemezsiniz. İkincisi, özetteki her alıntı kaynak metinle otomatik karşılaştırılır; doğrulanamayan bir alıntı varsa o özet üretime hiç çıkmaz. Ham metin her zaman bir tık ötededir.',
  },
  {
    q: 'Müvekkilimin verisi yapay zekâya gidiyor mu?',
    a: 'Hayır. Modele giden tek girdi kamuya açık mevzuat metnidir. Müvekkilinizin e-posta adresi yalnızca gönderim anında, bizim sunucumuzda iletiye eklenir; adını hiç tutmayız. Bu bir tercih değil, sistemin kırmızı çizgilerinden biri.',
  },
  {
    q: 'E-postalar kimin adına gidiyor?',
    a: 'Sizin. Büro paketinde kendi Gmail ya da Outlook / Microsoft 365 hesabınızı bağlarsınız ve ileti büronuzun kendi adresinden çıkar. Biz yalnızca gönderme izni isteriz — posta kutunuzu okuma ya da taslak oluşturma izni istemeyiz.',
  },
  {
    q: 'KVKK açısından veri sorumlusu kim?',
    a: 'Müvekkil verisi üzerinde veri sorumlusu sizsiniz; biz veri işleyeniz. Bu ayrımı Veri İşleyen Sözleşmesi’yle kurarız (KVKK m.12/2): panelde bir kez onaylarsınız, onaylanmadan müvekkil kaydı açılamaz.',
  },
  {
    q: 'Deneme süresinde panel boş mu açılacak?',
    a: 'Hayır. Kaydolduğunuz gün son otuz günün değişiklikleri, özetleriyle birlikte gelen kutunuzda olur; denemenin ilk saatinden gerçek mevzuatla çalışırsınız.',
  },
  {
    q: 'Deneme süresi sonunda otomatik ücret alınıyor mu?',
    a: 'Hayır. Denemeye başlarken kart bilgisi istemiyoruz, dolayısıyla çekecek bir şey de yok. Süre dolduğunda hesabınız durur; devam etmek isterseniz ödeme bilgilerinizi o zaman istiyoruz.',
  },
  {
    q: 'Kaç kaynak gerçekten çalışıyor?',
    a: `${LIVE_SOURCE_COUNT} kurumu doğrudan ve düzenli okuyoruz — Resmî Gazete (mükerrer sayılar dahil), Mevzuat Bilgi Sistemi, Yargıtay Hukuk Genel Kurulu, Danıştay kurulları, AYM, TBMM kanun teklifleri, KVKK, SPK, BDDK, TCMB, GİB (görüşe açılan taslaklar dahil), SGK ve diğerleri. ${VIA_GAZETTE_COUNT} kurumu (Rekabet Kurumu, SEDDK) Resmî Gazete’deki ilanlarından izliyoruz, çünkü siteleri otomatik erişime kapalı ve izinlerini bekliyoruz. KAP ve Ticaret Sicili Gazetesi henüz yok; nedenini Kaynaklar bölümünde yazdık.`,
  },
  {
    q: 'Onayladığım yazıyı kendi web sitemde nasıl yayımlarım?',
    a: 'Onayladığınız her yazının yanında “Dışa aktar” düğmesi var. WordPress, Wix ya da Webflow kullanıyorsanız HTML’i kopyalayıp başlığı başlık alanına, gövdeyi içerik alanına yapıştırırsınız; metin sitenizin kendi temasıyla görünür. Kendi kodlanmış siteniz varsa Markdown dosyası, siteyi bir ajans yönetiyorsa antetli Word dosyası alırsınız. Haftanın yazıları tek bir derleme makalesi olarak da çıkar. Yayımlamayı siz yaparsınız; site şifrenizi istemeyiz.',
  },
  {
    q: 'Belirli kanunları takip edebilir miyim?',
    a: 'Evet. Takip listenize kanunu numarasıyla eklersiniz — 6698, 6102, 4857 gibi. O kanuna atıf yapan ya da onu değiştiren her yeni düzenleme gelen kutunuzda ayrıca işaretlenir ve hiçbir öncelik filtresi onu geri plana atamaz.',
  },
  {
    q: 'Müvekkillerime her gün e-posta mı gidecek?',
    a: 'Siz seçersiniz: her akşam ya da haftada bir gün (varsayılan cuma). Haftalık seçerseniz müvekkiliniz o haftanın onaylı yazılarını tek bir derleme olarak alır. Kritik bir değişiklik ise ritmi beklemez, onayladığınız an gider.',
  },
  {
    q: 'Bir kurumun sitesi çalışmazsa ne olur?',
    a: 'Her kaynağın normal yayın ritmini ölçüyoruz; bir site art arda hata verirse, bizi reddederse ya da sayfası okunamaz hâle gelirse ekibimizin telefonuna alarm düşer ve siteye bir süre istek atmayı keseriz. Site dönünce aradaki yayınlar geriye dönük okunur. Resmî Gazete için ikinci bir okuma yolu var: günün fihristi açılmazsa aynı sayıyı Gazete’nin arşiv sayfasından okuruz. Kanun, yönetmelik ve tebliğler zaten Resmî Gazete’de de yayımlandığı için, bir kurumun sitesi düşse de bu metinler Gazete’den gelir.',
  },
  {
    q: 'Yeni bir yayını ne kadar sürede görürsünüz?',
    a: 'Her kurumu kendi yayın saatlerinde okuruz: Resmî Gazete’yi her gün sabah ve akşam yarım saatte bir, çoğu kurumu hafta içi mesai saatlerinde saatte bir. Pencere dışında da daha seyrek bakarız; kurumlar bazen beklenmedik saatte yayımlar. Gece 00:00–06:00 arası istek atmayız.',
  },
  {
    q: 'Kurumların sitelerini rahatsız ediyor musunuz?',
    a: 'Hayır, ve bu ciddiye aldığımız bir konu. Alan adı başına tek istek, aralarda en az beş saniye, yalnızca kurumun yayın saatlerinde. robots.txt’ye uyarız, kimliğimizi her istekte taşırız ve bir kurum durmamızı isterse aynı iş günü içinde dururuz.',
  },
  {
    q: 'İstediğim zaman bırakabilir miyim?',
    a: 'Evet, taahhüt yok. Aylık pakette dönem sonunda durur. Verilerinizi dışa aktarabilir, silinmesini talep edebilirsiniz; silme talebi geldiğinde müvekkil adresleri adres olmaktan çıkar ve yalnızca rıza kaydı delil olarak kalır.',
  },
];

export function Faq() {
  const [open, setOpen] = useState<number | null>(0);

  return (
    <Section id="sss" tone="ink" className="border-t border-white/6">
      <div className="grid grid-cols-1 gap-14 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] lg:gap-20">
        <div className="lg:sticky lg:top-28 lg:self-start">
          <SectionHead
            index={9}
            eyebrow="Sık sorulanlar"
            title={
              <>
                Sormadan önce <span className="seal-text">cevabı</span>.
              </>
            }
            lede="Bir hukukçunun ilk görüşmede soracağı şeyler. Zor olanları da yazdık."
          />
        </div>

        <div className="divide-y divide-white/8 border-y border-white/8">
          {QA.map((item, i) => {
            const isOpen = open === i;
            return (
              <Reveal key={item.q} delay={i * 50}>
                <div>
                  <button
                    type="button"
                    onClick={() => setOpen(isOpen ? null : i)}
                    aria-expanded={isOpen}
                    className="group flex w-full items-start gap-5 py-5 text-left"
                  >
                    <span className="rail-number mt-1.5 shrink-0 text-seal-500/60">
                      {String(i + 1).padStart(2, '0')}
                    </span>
                    <span
                      className={`flex-1 text-[16px] leading-[1.45] transition-colors duration-300 ${
                        isOpen ? 'text-text-on-ink' : 'text-text-on-ink-muted group-hover:text-text-on-ink'
                      }`}
                    >
                      {item.q}
                    </span>
                    <span
                      aria-hidden
                      className={`mt-1 flex h-5 w-5 shrink-0 items-center justify-center transition-transform duration-500 ${
                        isOpen ? 'rotate-45 text-seal-400' : 'text-text-on-ink-muted'
                      }`}
                    >
                      <svg width="13" height="13" viewBox="0 0 13 13" fill="none">
                        <path d="M6.5 1v11M1 6.5h11" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
                      </svg>
                    </span>
                  </button>

                  <div
                    className={`grid transition-[grid-template-rows,opacity] duration-500 ease-[cubic-bezier(0.16,1,0.3,1)] ${
                      isOpen ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'
                    }`}
                  >
                    <div className="overflow-hidden">
                      <p className="pb-6 pl-[52px] pr-8 text-[14.5px] leading-[1.75] text-text-on-ink-muted">
                        {item.a}
                      </p>
                    </div>
                  </div>
                </div>
              </Reveal>
            );
          })}
        </div>
      </div>
    </Section>
  );
}
