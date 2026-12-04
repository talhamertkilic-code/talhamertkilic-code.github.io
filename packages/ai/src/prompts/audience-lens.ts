/**
 * The audience lens: what each reader must not miss.
 *
 * A summary here is **not a shortening**. The same regulation says different
 * things to different readers: for a founder the load-bearing sentence may be
 * "notify within 30 days or face an administrative fine", while in the very same
 * text the sentence that matters to an investor is "the portfolio company's
 * licence must be renewed". Compressing the document evenly and losing both is
 * worse than producing nothing.
 *
 * So the lens is a checklist of questions the summary must answer *if the
 * document answers them*. It never pads: a question the source does not address
 * is left out rather than guessed at.
 */

/**
 * `practice` is the lawyer reading for their own practice rather than for a
 * client: a change to civil procedure or court fees concerns no founder and no
 * fund, and is still something a litigator must not miss. Its summaries go to
 * the lawyer's inbox and never to a client - `practice` is not a segment.
 */
export type Audience = 'entrepreneur' | 'investor' | 'practice';

export interface Lens {
  audienceTr: string;
  /** Questions to interrogate the source with, in priority order. */
  mustAnswerTr: readonly string[];
  /** What to put first when several things matter. */
  leadWithTr: string;
  /** Traps specific to this reader. */
  cautionsTr: readonly string[];
}

export const LENSES: Record<Audience, Lens> = {
  entrepreneur: {
    audienceTr: 'Girişimci / şirket sahibi',
    mustAnswerTr: [
      'Bana yeni bir yükümlülük doğuyor mu? (izin, bildirim, kayıt, raporlama, sözleşme değişikliği)',
      'Son tarih ne? Geçiş süresi var mı, ne zaman yürürlüğe giriyor?',
      'Yapmazsam ne olur? İdari para cezası tutarı, faaliyet kısıtı, ruhsat riski.',
      'Bana kaça mal olur? Doğrudan maliyet, sistem/personel değişikliği, danışmanlık.',
      'Bir fırsat mı? Teşvik, destek, muafiyet, eşik yükselmesi.',
      'Operasyonel olarak ne değişmeli? Hangi süreç, hangi belge, hangi sistem.',
      'Bu benim sektörümü/büyüklüğümü kapsıyor mu? Eşik ve istisnalar.',
    ],
    leadWithTr:
      'Aksiyon ve son tarih. Girişimcinin ilk sorusu "ne yapmam gerekiyor ve ne zamana kadar".',
    cautionsTr: [
      'Eşik değerleri (ciro, çalışan sayısı, işlem hacmi) atlanmamalı: çoğu düzenleme sadece belirli büyüklükleri bağlar ve bu bilgi "beni ilgilendiriyor mu" sorusunun cevabıdır.',
      'Ceza tutarları varsa aynen yazılmalı, yuvarlanmamalı.',
      'Geçiş hükümleri (mevcut sözleşmeler, devam eden işlemler) kolayca gözden kaçar ama girişimciyi doğrudan etkiler.',
    ],
  },

  investor: {
    audienceTr: 'Yatırımcı / fon',
    mustAnswerTr: [
      'Portföyümde hangi şirketler/sektörler etkileniyor?',
      'Değerlemeyi veya çıkış (exit) senaryosunu etkiler mi?',
      'Yatırım yapısına dokunuyor mu? Pay devri, pay sahipliği sınırı, yabancı sermaye kısıtı, imtiyaz.',
      'Yeni bir bildirim/izin eşiği var mı? (SPK, Rekabet Kurumu birleşme-devralma eşikleri, BDDK izni)',
      'Durum tespiti (due diligence) sorularım değişiyor mu? Yeni bir uyum riski kalemi doğuyor mu?',
      'Portföy şirketinde uyumsuzluk riski var mı? Sorumluluk yatırımcıya sıçrar mı?',
      'Raporlama ve kamuyu aydınlatma yükümlülüğü değişiyor mu?',
    ],
    leadWithTr:
      'Etki alanı ve büyüklüğü. Yatırımcının ilk sorusu "bu benim portföyümün neresine dokunuyor".',
    cautionsTr: [
      'Eşik ve oran değişiklikleri (pay oranı, kontrol tanımı, ciro eşiği) yatırımcı için belirleyicidir; sayılar aynen aktarılmalı.',
      'Yürürlük tarihi ile geçmişe etki ayrımı yapılmalı: devam eden işlemler kapsamda mı?',
      'Bir yükümlülüğün portföy şirketinde mi yoksa yatırımcıda mı doğduğu açıkça belirtilmeli.',
    ],
  },

  practice: {
    audienceTr: 'Avukat (kendi mesleki takibi için)',
    mustAnswerTr: [
      'Hangi kanun, yönetmelik veya maddeler değişti? Madde numaralarıyla.',
      'Süreler değişti mi? Dava açma, itiraz, başvuru, zamanaşımı ve hak düşürücü süreler.',
      'Görevli/yetkili mahkeme, zorunlu arabuluculuk, dava şartı veya harç değişti mi?',
      'Görülmekte olan (derdest) dosyalara etkisi ne? Geçiş hükümleri neler?',
      'Ne zaman yürürlüğe giriyor? Geriye etkisi var mı?',
      'Hangi dava ve iş türlerini etkiliyor?',
    ],
    leadWithTr:
      'Değişen hüküm ve süre/yürürlük. Avukatın ilk sorusu "dosyalarımda neyi değiştirmem gerekiyor ve ne zamandan itibaren".',
    cautionsTr: [
      'Süreler, tarihler ve madde numaraları aynen aktarılmalı; bir günlük fark hak kaybı demektir.',
      'Geçiş hükümleri ve derdest dosyalara uygulanıp uygulanmayacağı ayrıca yazılmalı.',
      'Kaynakta olmayan uygulama önerisi veya içtihat yorumu yazılmamalı.',
    ],
  },
};

/**
 * The instruction block injected into the summarisation prompt.
 *
 * Written in Turkish because the model writes Turkish here, and mixing the
 * instruction language with the output language reliably degrades the output.
 */
export function lensInstructionsTr(audience: Audience): string {
  const lens = LENSES[audience];
  return [
    `OKUYUCU: ${lens.audienceTr}`,
    '',
    'Bu bir kısaltma değil. Amaç metni küçültmek değil, bu okuyucunun BİLMESİ GEREKEN',
    'bilgiyi eksiksiz ve vurgulu biçimde önüne koymak. Belge uzunsa ama kritik bir',
    'ayrıntı içeriyorsa, o ayrıntı özette KALIR.',
    '',
    'Aşağıdaki soruları kaynağa sor. Kaynak bir soruyu cevaplıyorsa cevabı özete',
    'MUTLAKA gir; cevaplamıyorsa o soruyu atla. Cevabı uydurma, tahmin etme.',
    '',
    ...lens.mustAnswerTr.map((q, i) => `${i + 1}. ${q}`),
    '',
    `ÖNCE ŞUNU YAZ: ${lens.leadWithTr}`,
    '',
    'DİKKAT:',
    ...lens.cautionsTr.map((c) => `- ${c}`),
    '',
    'Sayılar, tarihler, madde numaraları, oranlar ve para tutarları kaynaktaki',
    'haliyle aynen aktarılır; yuvarlanmaz, sadeleştirilmez.',
  ].join('\n');
}

/**
 * Would this document say anything to this reader?
 *
 * A summary that has to reach for relevance is worse than none: it costs the
 * lawyer attention and teaches their client to stop opening the emails. When the
 * lens finds nothing, we do not write.
 */
export function shouldSummariseFor(
  documentAudience: 'entrepreneur' | 'investor' | 'both' | 'none',
  audience: Audience,
): boolean {
  if (audience === 'practice') return documentAudience === 'none';
  if (documentAudience === 'none') return false;
  if (documentAudience === 'both') return true;
  return documentAudience === audience;
}
