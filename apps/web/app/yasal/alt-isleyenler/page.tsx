import Link from 'next/link';
import type { Metadata } from 'next';
import { LegalPage, Missing } from '@/components/legal/LegalPage';

export const metadata: Metadata = {
  title: 'Alt Veri İşleyenler',
  description:
    'Mevzudar’ın hizmeti sunarken yararlandığı sağlayıcılar, bulundukları yer ve her birine hangi verinin gittiği.',
  alternates: { canonical: '/yasal/alt-isleyenler' },
};

/**
 * Who else touches the data, and exactly what reaches each of them.
 *
 * The column that matters is "what goes there". Anthropic is on the list with
 * "kişisel veri gitmez" because that is the whole point of the architecture -
 * and a list that left the AI provider off would invite the question it
 * answers. Providers not chosen yet are listed as not chosen yet, not skipped.
 */

const PROVIDERS: {
  name: string;
  role: string;
  region: string;
  data: React.ReactNode;
}[] = [
  {
    name: 'Supabase Inc.',
    role: 'Veritabanı ve kimlik doğrulama',
    region: 'Avrupa Birliği (Frankfurt, Almanya)',
    data: 'Kullanıcı e-posta adresleri ve oturum kayıtları; Büro paketinde müvekkil e-posta adresleri, segmentleri, profil etiketleri (konu, sektör, lisans, dil), onay ve gönderim kayıtları. Posta kutusu erişim anahtarları burada alan düzeyinde şifreli tutulur.',
  },
  {
    name: 'Google LLC',
    role: 'Google ile giriş; hizmet bildirimi e-postaları (Google Workspace); Büro paketinde Gmail üzerinden gönderim',
    region: 'ABD ve Google’ın küresel altyapısı',
    data: 'Girişte kimliğinizi doğrular. Size gönderdiğimiz hizmet bildirimleri (incelemenizi bekleyen yayınlar, uyum takvimi hatırlatmaları) Google Workspace üzerinden çıkar; bu yolla e-posta adresiniz ve iletinin içeriği Google’a ulaşır. Bu iletilerde yalnızca sayılar ve kamuya açık mevzuat başlıkları bulunur, müvekkil bilgisi bulunmaz. Büro Gmail bağladıysa müvekkil gönderimi büronun kendi Gmail hesabından yapılır; iletinin alıcı adresi ve içeriği Google’a bu yolla ulaşır.',
  },
  {
    name: 'Microsoft Corporation',
    role: 'Büro paketinde, büro Outlook / Microsoft 365 bağladıysa gönderim',
    region: 'Büronun Microsoft 365 kiracısının bölgesi; kişisel Outlook.com hesaplarında Microsoft’un küresel altyapısı',
    data: 'Gönderim, büronun kendi Microsoft hesabından yapılır; iletinin alıcı adresi ve içeriği Microsoft’a bu yolla ulaşır. Büro Gmail kullanıyorsa Microsoft’a hiçbir veri gitmez.',
  },
  {
    name: 'Anthropic PBC',
    role: 'Mevzuat özetlerinin üretilmesi ve İngilizce / Almanca çevirisi',
    region: 'ABD',
    data: <strong>Kişisel veri gitmez. Yalnızca kamuya açık mevzuat metni gönderilir.</strong>,
  },
  // Missing until 2026-09-19, while every document the crawler read was being
  // classified by it (apps/worker/src/pipeline.ts, createOpenAiClassifier) - and
  // Anthropic above was credited with the classifying. Same terms as Anthropic:
  // public legislation text only (CLAUDE.md red line #1).
  {
    name: 'OpenAI, L.L.C.',
    role: 'Yayınların sınıflandırılması (konu, ilgili kitle, aciliyet)',
    region: 'ABD',
    data: <strong>Kişisel veri gitmez. Yalnızca kamuya açık mevzuat metni gönderilir.</strong>,
  },
  {
    name: 'Telegram',
    role: 'Sistem arızası ve kaynak alarmlarının operatöre iletilmesi',
    region: 'Küresel',
    data: <strong>Kişisel veri gitmez. Yalnızca kaynak ve sistem durumu.</strong>,
  },
];

const PENDING = [
  { role: 'Uygulama barındırma (web, API ve arka plan işleri)', note: 'sağlayıcı seçildiğinde' },
  { role: 'Ödeme ve faturalandırma (lisanslı ödeme kuruluşu; kart ve fatura bilgileri yalnızca onda durur)', note: 'ücretli abonelik başladığında' },
];

export default function SubprocessorsPage() {
  return (
    <LegalPage
      path="/yasal/alt-isleyenler"
      description={String(metadata.description)}
      title="Alt Veri İşleyenler"
      summary={
        <p>
          Hizmeti sunmak için yararlandığımız sağlayıcılar, verinin bulunduğu yer ve her birine neyin gittiği.
          Listeye yeni bir sağlayıcı eklenmeden en az 30 gün önce Büro paketindeki müşterilerimize bildiririz.
        </p>
      }
      version="1.0"
      sections={[
        {
          id: 'liste',
          title: 'Güncel liste',
          content: (
            <div className="legal-table">
              <table>
                <thead>
                  <tr>
                    <th>Sağlayıcı</th>
                    <th>Ne için</th>
                    <th>Nerede</th>
                    <th>Oraya ne gider</th>
                  </tr>
                </thead>
                <tbody>
                  {PROVIDERS.map((p) => (
                    <tr key={p.name}>
                      <td>
                        <strong>{p.name}</strong>
                      </td>
                      <td>{p.role}</td>
                      <td>{p.region}</td>
                      <td>{p.data}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ),
        },
        {
          id: 'secilecek',
          title: 'Henüz seçilmemiş olanlar',
          content: (
            <>
              <p>Aşağıdaki hizmetler için sağlayıcı seçildiğinde bu sayfa, yürürlükten önce güncellenir:</p>
              <ul>
                {PENDING.map((p) => (
                  <li key={p.role}>
                    {p.role} — <Missing label={p.note} />
                  </li>
                ))}
              </ul>
            </>
          ),
        },
        {
          id: 'guvenceler',
          title: 'Güvenceler',
          content: (
            <p>
              Yurt dışına yapılan kişisel veri aktarımları KVKK m.9 uyarınca, Kurulca ilan edilen standart
              sözleşmeler akdedilerek ve Kurula bildirilerek yapılır. Alt işleyenlere{' '}
              <Link href="/yasal/veri-isleme-sozlesmesi">Veri İşleyen Sözleşmesi</Link>’ndekinden az olmayan
              gizlilik ve güvenlik yükümlülükleri yükleriz.
            </p>
          ),
        },
      ]}
    />
  );
}
