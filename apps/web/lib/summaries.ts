import type { GeneratedSummary, PublishedChange } from './panel-data';

/**
 * Stands in for the model call the worker will make.
 *
 * The real one sends the source text and the style's prompt to Claude, then
 * verifies every returned quote against that text before the summary is allowed
 * to exist. What matters for the panel is the shape - a subject, a body, and the
 * passages it leaned on with a reason for each - because that is what the screen
 * has to show, and a screen built against a shape that turns out to be wrong is
 * a rewrite rather than a swap.
 *
 * The bodies below are written out for one document on purpose. A style picker
 * where six of eight options produce the same paragraph teaches nothing about
 * whether the styles are actually different, which is the thing worth seeing
 * before any of this is wired to a model.
 */

const STYLE_NAMES: Record<string, string> = {
  flash: 'Flaş Bülten',
  executive: 'Yönetici Özeti',
  action_list: 'Aksiyon Listesi',
  before_after: 'Önce / Sonra',
  risk_card: 'Risk & Yaptırım Kartı',
  client_letter: 'Müvekkile Mektup',
  faq: 'Soru-Cevap',
  technical: 'Teknik Şerh',
};

type Body = { subjectTr: string; bodyTr: string };

const WRITTEN: Record<string, Record<string, Body>> = {
  'd-1': {
    executive: {
      subjectTr: 'Ödeme kuruluşlarında uzaktan kimlik tespiti: ne değişti, ne yapmalı',
      bodyTr: [
        'Değişiklik, uzaktan müşteri kabulünde görüntülü görüşmeye ek olarak canlılık doğrulamasını zorunlu kılıyor. Yönetmelik canlılık doğrulamasını “müşterinin fiziksel olarak mevcut olduğunun teknik yöntemlerle tespit edilmesi” olarak tanımlıyor; yani mevcut görüntülü görüşme çözümünüz tek başına yeterli değil.',
        'Kapsam dar tutulmuş. Geçici madde 4, değişikliğin yürürlüğünden önce kurulmuş müşteri ilişkilerini dışarıda bırakıyor ve mevcut müşteriler için yeniden kimlik tespiti istemiyor. Yükümlülük yalnızca yeni müşteri kabul akışlarını ilgilendiriyor.',
        'Takvim 1 Ocak 2027’de başlıyor. Yapılacak iş hukuki değil teknik: kimlik tespiti akışını sağlayan tedarikçinin canlılık desteği bugün sorulmalı, çünkü desteklemiyorsa entegrasyon süresi bu takvime sığmayabilir.',
      ].join('\n\n'),
    },
    action_list: {
      subjectTr: 'Uzaktan kimlik tespiti — yapılacaklar',
      bodyTr: [
        '☐ Mevcut kimlik tespiti tedarikçisine canlılık doğrulaması desteği sorulsun — BT / Operasyon — 30.09.2026',
        '☐ Desteklenmiyorsa alternatif tedarikçi değerlendirmesi başlatılsın — BT — 31.10.2026',
        '☐ Yeni müşteri kabul akışına canlılık adımı eklensin ve test edilsin — BT — 30.11.2026',
        '☐ Mevcut müşteriler için işlem yapılmasın; geçici madde 4 kapsam dışı bırakıyor — Uyum — bilgi',
        '☐ Kabul akışı prosedürü ve saklama süreleri güncellensin — Uyum — 15.12.2026',
        '☐ Canlı ortama alma tamamlansın — BT — 31.12.2026',
      ].join('\n'),
    },
    before_after: {
      subjectTr: 'm.12/3 — önce ve sonra',
      bodyTr: [
        'ESKİ HÂLİ',
        '“Ödeme hizmeti sağlayıcısı, uzaktan iletişim aracıyla müşteri edinim sürecinde kimlik tespitini görüntülü görüşme yöntemiyle yapar.”',
        '',
        'YENİ HÂLİ',
        '“Ödeme hizmeti sağlayıcısı, uzaktan iletişim aracıyla müşteri edinim sürecinde kimlik tespitini görüntülü görüşme ve canlılık doğrulaması yöntemlerini birlikte kullanarak yapar. Canlılık doğrulaması, müşterinin fiziksel olarak mevcut olduğunun teknik yöntemlerle tespit edilmesini ifade eder.”',
        '',
        'DEĞİŞEN İBARE',
        '“görüntülü görüşme yöntemiyle” → “görüntülü görüşme ve canlılık doğrulaması yöntemlerini birlikte kullanarak”',
        '',
        'EKLENEN',
        'Geçici madde 4 — mevcut müşteri ilişkileri kapsam dışı.',
      ].join('\n'),
    },
    risk_card: {
      subjectTr: 'Risk ve yaptırım — uzaktan kimlik tespiti',
      bodyTr: [
        'YÜKÜMLÜLÜK',
        '01.01.2027’den itibaren uzaktan müşteri kabulünde canlılık doğrulaması zorunlu.',
        '',
        'İHLALDE',
        'Kimlik tespiti yükümlülüğünün ihlali idari yaptırıma konu olur; tekrarlanan ihlaller faaliyet iznini etkileyebilir. Bu yönetmelik ayrı bir ceza öngörmüyor, genel hükümler işler.',
        '',
        'UYUM TAKVİMİ',
        'Yürürlüğe yaklaşık dört ay. Teknik entegrasyon gerektirdiği için fiilî süre bundan kısa.',
        '',
        'KAPSAM DIŞI',
        'Mevcut müşteri ilişkileri — yeniden doğrulama yükümlülüğü yok.',
      ].join('\n'),
    },
    client_letter: {
      subjectTr: 'Ödeme kuruluşlarını ilgilendiren yönetmelik değişikliği hk.',
      bodyTr: [
        'Sayın Yetkili,',
        '',
        '4 Eylül 2026 tarihli ve 33364 sayılı Resmî Gazete’de yayımlanan değişiklikle, uzaktan müşteri kabul süreçlerinde kimlik tespitinin görüntülü görüşme ve canlılık doğrulaması birlikte kullanılarak yapılması zorunlu hâle getirilmiştir.',
        '',
        'Düzenleme 1 Ocak 2027 tarihinde yürürlüğe girecek olup yalnızca bu tarihten sonra kurulacak müşteri ilişkilerini kapsamaktadır. Mevcut müşterileriniz için yeniden kimlik tespiti yapılması gerekmemektedir.',
        '',
        'Bu aşamada önerimiz, kimlik tespiti hizmeti aldığınız teknik tedarikçinizle görüşerek canlılık doğrulaması desteğinin mevcut olup olmadığını teyit etmenizdir. Desteklenmiyorsa entegrasyon süresinin takvime sığması için çalışmanın bu ay başlatılması yerinde olacaktır.',
        '',
        'Konuya ilişkin sorularınız için bize ulaşabilirsiniz.',
        '',
        'Saygılarımızla,',
      ].join('\n'),
    },
    faq: {
      subjectTr: 'Uzaktan kimlik tespiti — sık sorulanlar',
      bodyTr: [
        'S: Mevcut müşterilerimizi yeniden doğrulamamız gerekiyor mu?',
        'C: Hayır. Geçici madde 4, yürürlükten önce kurulmuş müşteri ilişkilerini kapsam dışı bırakıyor.',
        '',
        'S: Ne zamana kadar hazır olmalıyız?',
        'C: 1 Ocak 2027. Yükümlülük o tarihten itibaren kurulan ilişkiler için işliyor.',
        '',
        'S: Görüntülü görüşme yapıyoruz, yeterli değil mi?',
        'C: Değil. Yönetmelik ikisinin “birlikte” kullanılmasını istiyor; canlılık doğrulaması ayrı bir teknik adım.',
        '',
        'S: Canlılık doğrulaması tam olarak nedir?',
        'C: Yönetmeliğin tanımı — müşterinin fiziksel olarak mevcut olduğunun teknik yöntemlerle tespit edilmesi.',
        '',
        'S: Uymazsak ne olur?',
        'C: Kimlik tespiti yükümlülüğünün ihlali idari yaptırıma konu olur; genel hükümler uygulanır.',
      ].join('\n'),
    },
    technical: {
      subjectTr: 'RG 33364 — m.12/3 değişikliği ve geçici m.4 şerhi',
      bodyTr: [
        'Değiştirilen hüküm: Ödeme Hizmetleri ve Elektronik Para İhracı ile Ödeme Hizmeti Sağlayıcıları Hakkında Yönetmelik (RG 31676, 1/12/2021) m.12/3.',
        '',
        'Değişiklik, uzaktan kimlik tespitinde kullanılacak yöntemi tekil olmaktan çıkarıp kümülatif hâle getiriyor: “görüntülü görüşme ve canlılık doğrulaması yöntemlerini birlikte kullanarak”. Fıkraya canlılık doğrulamasının tanımı da eklenmiş; tanım teknik yöntemi belirlemiyor, sonucu tarif ediyor (“fiziksel olarak mevcut olduğunun tespiti”), dolayısıyla yöntem serbestisi korunuyor.',
        '',
        'Geçici m.4 ile getirilen istisna zaman bakımından uygulama kuralıdır: yürürlükten önce kurulmuş müşteri ilişkileri bakımından m.12/3 uygulanmaz. İstisna ilişkiye bağlanmış, işleme değil — aynı müşterinin yürürlükten sonraki yeni ürün başvurusunda hangi rejimin işleyeceği metinden doğrudan çıkmıyor; lafzî yorum istisnanın devam ettiği yönündedir.',
        '',
        'Yürürlük: m.3 uyarınca 1/1/2027. Yürütme TCMB Başkanı (m.4).',
      ].join('\n'),
    },
  },
};

export function summaryFor(
  change: PublishedChange,
  style: string,
  audience: GeneratedSummary['audience'],
): GeneratedSummary {
  if (style === 'flash') return { ...change.flash, audience };

  const written = WRITTEN[change.id]?.[style];
  const styleName = STYLE_NAMES[style] ?? style;

  return {
    style,
    styleNameTr: styleName,
    audience,
    subjectTr: written?.subjectTr ?? change.flash.subjectTr,
    bodyTr:
      written?.bodyTr ??
      `${change.flash.bodyTr}\n\n(${styleName} biçimi, ${
        audience === 'investor' ? 'yatırımcı' : audience === 'practice' ? 'avukat' : 'girişimci'
      } perspektifiyle.)`,
    // Provenance follows the document, not the style: the passages that decide
    // what a change means are the same ones whichever way it is written up.
    citations: change.flash.citations,
    generatedAt: new Date().toISOString(),
    model: 'claude-opus-5',
  };
}
