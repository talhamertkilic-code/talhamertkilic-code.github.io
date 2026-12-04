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
 * Three lists, because they are three different legal positions. A processor
 * (KVKK m.3/1-ğ) is someone we hand personal data to and answer for. The AI
 * providers and the alert channel receive none, and they are listed so the
 * question they answer is never asked - but calling them "alt veri işleyen"
 * would be wrong. The firm's own mail provider is neither: the firm picks it
 * and contracts with it, and until 2026-09-28 it sat in our processor table,
 * which claimed a relationship we do not have.
 */

type Provider = { name: string; role: string; region: string; data: React.ReactNode };

const PROCESSORS: Provider[] = [
  {
    name: 'Supabase Inc.',
    role: 'Veritabanı barındırma',
    region: 'Avrupa Birliği (Frankfurt, Almanya)',
    data: 'Giriş adları, şifre ve kurtarma kodlarının geri çevrilemez özetleri, oturum ve denetim kayıtları, bildirim adresleri; müvekkil kaydeden bürolar için müvekkil e-posta adresleri, segmentleri, profil etiketleri (konu, sektör, lisans, dil), onay ve gönderim kayıtları ile posta kutusu bağlantı bilgileri (şifre alan düzeyinde ayrıca şifreli).',
  },
  {
    name: 'Google LLC',
    role: 'Hizmet bildirimi e-postaları (Google Workspace) ve bize yazılan e-postalar',
    region: 'ABD ve Google’ın küresel altyapısı',
    data: 'Bildirim adresi verdiyseniz, size gönderdiğimiz hizmet bildirimleri (incelemenizi bekleyen yayınlar, uyum takvimi hatırlatmaları, takip ettiğiniz mevzuattaki değişiklik) Google Workspace üzerinden çıkar; adresiniz ve iletinin içeriği Google’a ulaşır. Bu iletilerde yalnızca sayılar ve kamuya açık mevzuat başlıkları bulunur, müvekkil bilgisi bulunmaz. Bize yazdığınız e-postalar da Google’ın posta hizmetinde durur.',
  },
];

const NO_PERSONAL_DATA: Provider[] = [
  {
    name: 'Anthropic PBC',
    role: 'Mevzuat özetlerinin üretilmesi ve İngilizce / Almanca çevirisi',
    region: 'ABD',
    data: 'Yalnızca kamuya açık mevzuat metni.',
  },
  // Classifies every document the crawler reads (apps/worker/src/pipeline.ts,
  // createOpenAiClassifier). Same terms as Anthropic: public legislation text
  // only (CLAUDE.md red line #1).
  {
    name: 'OpenAI, L.L.C.',
    role: 'Yayınların sınıflandırılması (konu, ilgili kitle, aciliyet)',
    region: 'ABD',
    data: 'Yalnızca kamuya açık mevzuat metni.',
  },
  {
    name: 'Telegram',
    role: 'Sistem arızası ve kaynak alarmlarının operatöre iletilmesi',
    region: 'Küresel',
    data: 'Yalnızca kaynak ve sistem durumu.',
  },
];

const PENDING = [
  { role: 'Uygulama barındırma (web, API ve arka plan işleri; teknik erişim kayıtları dahil)', note: 'sağlayıcı seçildiğinde' },
  { role: 'Ödeme ve faturalandırma (lisanslı ödeme kuruluşu; kart ve fatura bilgileri yalnızca onda durur)', note: 'ücretli abonelik başladığında' },
];

function ProviderTable({ rows, dataHeading }: { rows: readonly Provider[]; dataHeading: string }) {
  return (
    <div className="legal-table">
      <table>
        <thead>
          <tr>
            <th>Sağlayıcı</th>
            <th>Ne için</th>
            <th>Nerede</th>
            <th>{dataHeading}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((p) => (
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
  );
}

export default function SubprocessorsPage() {
  return (
    <LegalPage
      path="/yasal/alt-isleyenler"
      description={String(metadata.description)}
      title="Alt Veri İşleyenler"
      summary={
        <p>
          Hizmeti sunmak için yararlandığımız sağlayıcılar, verinin bulunduğu yer ve her birine neyin gittiği —
          kişisel veri işleyenler ile kişisel veri hiç gitmeyenler ayrı ayrı.
        </p>
      }
      version="1.1"
      sections={[
        {
          id: 'liste',
          title: 'Alt veri işleyenler',
          content: <ProviderTable rows={PROCESSORS} dataHeading="Oraya ne gider" />,
        },
        {
          id: 'kisisel-veri-gitmeyenler',
          title: 'Kişisel veri gitmeyen hizmetler',
          content: (
            <>
              <p>
                Aşağıdaki sağlayıcılar alt veri işleyen değildir: onlara hiçbir kişisel veri gönderilmez. Şeffaflık
                için listelenir.
              </p>
              <ProviderTable rows={NO_PERSONAL_DATA} dataHeading="Oraya giden tek şey" />
            </>
          ),
        },
        {
          id: 'buro-saglayicisi',
          title: 'Büronuzun kendi e-posta sağlayıcısı',
          content: (
            <p>
              Müvekkil iletileri büronun kendi posta kutusundan, büronun panelde tanımladığı SMTP
              sunucusu üzerinden çıkar (Google Workspace, Microsoft 365, Yandex, büronun kendi hostingi ya da başka
              bir sağlayıcı). Bu sağlayıcıyı büro seçer ve onunla sözleşmeyi büro yapar; Mevzudar’ın alt veri
              işleyeni değildir ve ileti Mevzudar’ın sunucularına uğramaz. Müvekkil aydınlatma metninde bu
              sağlayıcıyı büro kendisi belirtir.
            </p>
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
              Yurt dışına yapılan kişisel veri aktarımları KVKK m.9/4 uyarınca, Kurulca ilan edilen standart
              sözleşmeler akdedilerek ve imzadan itibaren beş iş günü içinde Kurula bildirilerek yapılır. Alt
              işleyenlere <Link href="/yasal/veri-isleme-sozlesmesi">Veri İşleyen Sözleşmesi</Link>’ndekinden az
              olmayan gizlilik ve güvenlik yükümlülükleri yükleriz. Listeye kişisel veri işleyen yeni bir sağlayıcı
              eklenmeden en az 30 gün önce müvekkil kaydeden müşterilerimize panelde bildiririz.
            </p>
          ),
        },
      ]}
    />
  );
}
