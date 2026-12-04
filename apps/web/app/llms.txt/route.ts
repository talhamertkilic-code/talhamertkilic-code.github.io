import { COPY } from '@/lib/copy';
import { GUIDES } from '@/lib/guides';
import { LIVE_SOURCE_COUNT, PLANS, TRIAL, VIA_GAZETTE_COUNT, formatTry } from '@/lib/product';
import { SITE_URL } from '@/lib/site';

/**
 * What this product is, in plain text, for the crawlers that read for an answer
 * engine rather than for an index.
 *
 * The convention (llms.txt) is young and no engine is obliged to read it. It
 * costs one file, and what it buys is the thing a marketing page is worst at:
 * saying, without ornament, what the product does, what it refuses to do, what
 * it costs and who it is for. An engine asked "Türkiye'de mevzuat takibi için
 * ne var" has to decide what we are from something; this is that something,
 * and it agrees with the page because both are built from the same values.
 *
 * Nothing here is a claim the site does not make elsewhere. If a line here
 * cannot be found in the product, it is a lie told to a machine, which is how
 * a page stops being cited.
 */

export const dynamic = 'force-static';

function planLine(plan: (typeof PLANS)[number]): string {
  const price =
    plan.monthlyMinor === null
      ? 'teklif usulü (fiyat görüşmeyle belirlenir)'
      : `aylık ${formatTry(plan.monthlyMinor)} ₺, KDV dahil (yıllık ${formatTry(plan.yearlyTotalMinor ?? 0)} ₺ — on aylık bedel)`;
  const seats = plan.seats === null ? 'sınırsız kullanıcı' : `${plan.seats} kullanıcı`;
  const clients =
    plan.clientLimit === null ? 'sınırsız müvekkil' : plan.clientLimit === 0 ? 'müvekkile gönderim yok' : `${plan.clientLimit} müvekkile kadar`;
  return `- ${plan.nameTr}: ${price}. ${seats}, ${clients}. ${plan.taglineTr}.`;
}

export function GET(): Response {
  const body = [
    '# Mevzudar',
    '',
    `> ${COPY.tr.meta.description}`,
    '',
    'Mevzudar, Türkiye mevzuatını takip eden bir yazılımdır: hukuk büroları ve',
    'uyum birimleri için mevzuat takibi, Resmî Gazete izleme, değişikliklerin',
    'özetlenmesi ve — hukukçunun onayıyla — müvekkile bilgilendirme gönderimi.',
    'Bir mevzuat/içtihat arşivi değildir: aramak yerine, çıkanı getirir.',
    '',
    '## Ne yapar',
    '',
    `- ${LIVE_SOURCE_COUNT} kurumu her gün kendi yayın saatinde okur; ${VIA_GAZETTE_COUNT} kurumu Resmî Gazete ilanları üzerinden izler.`,
    '- Kaynaklar arasında Resmî Gazete, Yargıtay ve Danıştay kurul kararları, Anayasa Mahkemesi, TBMM kanun teklifleri, BDDK, SPK, KVKK, GİB, EPDK, TCMB vardır.',
    '- Her değişikliği sekiz ayrı özet stilinde yazar; her alıntı kaynak metinle otomatik karşılaştırılır, doğrulanamayan alıntı üretime çıkmaz.',
    '- Takip listesi: bir kanunu numarasıyla takip edersiniz, ona dokunan her düzenleme işaretlenir ve hiçbir öncelik kuralı onu geri plana atamaz.',
    '- Uyum takvimi: metinden okunan yürürlük ve son tarihler Outlook/Google Takvim aboneliğine düşer.',
    '- Müvekkil bilgilendirmesi büronun kendi posta kutusundan (SMTP: Gmail, Microsoft 365, Yandex ya da büronun kendi sunucusu), avukat onayından sonra gider.',
    '',
    '## Ne yapmaz (ürünün kırmızı çizgileri)',
    '',
    '- Hukukçu onayı olmadan hiçbir e-posta gönderilmez; onay hem metni hem alıcı listesini kapsar.',
    '- Yapay zekâ modeline kişisel veri gönderilmez: modele giden tek girdi kamuya açık mevzuat metnidir.',
    '- Müvekkilin adı tutulmaz — yalnızca e-posta adresi, segment ve kapalı listelerden profil etiketleri.',
    '- Kurumların sitelerine nezaket kurallarıyla bağlanılır: alan adı başına tek istek, aralarda en az beş saniye, gece 00:00–06:00 arası hiç istek yok, robots.txt’ye uyulur.',
    '',
    '## Paketler',
    '',
    ...PLANS.map(planLine),
    `- Deneme: ${TRIAL.days} gün, kart bilgisi istenmez, her e-posta adresi için bir kez.`,
    '',
    '## Bağlantılar',
    '',
    `- Ana sayfa (Türkçe): ${SITE_URL}/`,
    `- English: ${SITE_URL}/en`,
    `- Deutsch: ${SITE_URL}/de`,
    ...GUIDES.map((guide) => `- ${guide.navLabel}: ${SITE_URL}${guide.href} — ${guide.summary}`),
    `- Güvenlik: ${SITE_URL}/guvenlik`,
    `- Tarayıcı kimliği ve nezaket kuralları: ${SITE_URL}/bot`,
    `- Yasal metinler: ${SITE_URL}/yasal`,
    `- İletişim: ${SITE_URL}/iletisim`,
    '',
  ].join('\n');

  return new Response(body, {
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'public, max-age=3600',
    },
  });
}
