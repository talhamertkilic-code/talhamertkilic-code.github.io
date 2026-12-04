import Link from 'next/link';
import type { Metadata } from 'next';
import { CompanyField, CompanyName, LegalPage } from '@/components/legal/LegalPage';
import { COMPANY } from '@/lib/company';

export const metadata: Metadata = {
  title: 'KVKK Aydınlatma Metni',
  description:
    'Mevzudar hangi kişisel verileri, hangi amaç ve hukuki sebeple işler; kime aktarır, ne kadar saklar ve KVKK m.11 kapsamındaki haklarınızı nasıl kullanırsınız.',
  alternates: { canonical: '/yasal/kvkk-aydinlatma' },
};

/**
 * The KVKK disclosure for the people whose data we control: visitors, users,
 * invited colleagues, people who write to us.
 *
 * Written from the schema, not from a template. Every category below is a
 * table that exists (`users`, `memberships`, `email_accounts`, `trial_claims`,
 * `invitations`, `audit_log`, `partner_inquiries`), and every retention period
 * is a row in `retention_policies`. Client data is not here: for it the firm
 * is the controller and we are its processor, which the DPA covers.
 *
 * What is not collected is said as plainly as what is: no name, no firm name,
 * no address, no billing details. Data that is never held cannot leak.
 */
export default function KvkkNoticePage() {
  return (
    <LegalPage
      path="/yasal/kvkk-aydinlatma"
      description={String(metadata.description)}
      title="KVKK Aydınlatma Metni"
      summary={
        <p>
          6698 sayılı Kişisel Verilerin Korunması Kanunu’nun 10. maddesi ve Aydınlatma Yükümlülüğünün Yerine
          Getirilmesinde Uyulacak Usul ve Esaslar Hakkında Tebliğ uyarınca; sitemizi ziyaret eden, Mevzudar’ı
          kullanan ve bize yazan kişilerin kişisel verilerini nasıl işlediğimizi açıklar.
        </p>
      }
      version="1.0"
      sections={[
        {
          id: 'veri-sorumlusu',
          title: 'Veri sorumlusu',
          content: (
            <>
              <p>
                Bu metinde anlatılan işlemelerin veri sorumlusu <CompanyName />’dır (“Mevzudar”, “biz”).
              </p>
              <ul>
                <li>
                  Adres: <CompanyField field="addressTr" label="adres" />
                </li>
                <li>
                  MERSİS numarası: <CompanyField field="mersisNo" label="MERSİS no" />
                </li>
                <li>
                  KEP adresi: <CompanyField field="kepAddress" label="KEP adresi" />
                </li>
                <li>
                  E-posta: <a href={`mailto:${COMPANY.email}`}>{COMPANY.email}</a>
                </li>
              </ul>
            </>
          ),
        },
        {
          id: 'kapsam',
          title: 'Bu metin kimi kapsar',
          content: (
            <>
              <p>
                Site ziyaretçilerini; Mevzudar hesabı açan büro yöneticilerini ve büro üyelerini; ekibe davet
                edilen meslektaşları; bize e-posta ile yazan ya da Partner paketi için görüşme talep eden kişileri
                kapsar.
              </p>
              <p>
                <strong>Büroların müvekkillerine ait veriler bu metnin kapsamında değildir.</strong> Bir büro
                müvekkillerini Mevzudar’a kaydettiğinde, o veriler üzerinde veri sorumlusu büronun kendisidir;
                Mevzudar büro adına ve talimatıyla işleyen <em>veri işleyen</em>dir (KVKK m.3/1-ğ, m.12/2). Bu
                ilişki <Link href="/yasal/veri-isleme-sozlesmesi">Veri İşleyen Sözleşmesi</Link> ile kurulur;
                müvekkillerin aydınlatılması büroya aittir ve bunun için bir{' '}
                <Link href="/yasal/muvekkil-aydinlatma-sablonu">şablon</Link> sunarız.
              </p>
            </>
          ),
        },
        {
          id: 'islenen-veriler',
          title: 'İşlediğimiz veriler, amaçları ve hukuki sebepleri',
          content: (
            <>
              <div className="legal-table">
                <table>
                  <thead>
                    <tr>
                      <th>Kategori</th>
                      <th>Veriler</th>
                      <th>Amaç</th>
                      <th>Hukuki sebep</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td>Kimlik ve iletişim</td>
                      <td>E-posta adresi (Google ile girişte doğrulanır)</td>
                      <td>Giriş; büro içinde kimin ne yaptığının gösterilmesi; hizmet bildirimleri ve destek yazışmaları</td>
                      <td>m.5/2-c sözleşmenin kurulması ve ifası</td>
                    </tr>
                    <tr>
                      <td>Müşteri işlem</td>
                      <td>Rolünüz, paket ve deneme durumu, taslak düzenleme ve onay işlemleri, bildirim tercihleri</td>
                      <td>Hizmetin sunulması; onayın kim tarafından ve ne zaman verildiğinin kaydı</td>
                      <td>m.5/2-c; m.5/2-e bir hakkın tesisi, kullanılması veya korunması</td>
                    </tr>
                    <tr>
                      <td>İşlem güvenliği</td>
                      <td>Oturum bilgileri ve denetim kaydı (hangi işlemi ne zaman yaptığınız). IP adresiniz yalnızca aşırı istekleri sınırlamak için kısa süre bellekte tutulur; kaydedilmez</td>
                      <td>Hesap ve veri güvenliği, kötüye kullanımın önlenmesi, hesap verebilirlik</td>
                      <td>m.5/2-ç hukuki yükümlülük (KVKK m.12); m.5/2-f meşru menfaat</td>
                    </tr>
                    <tr>
                      <td>Gönderim hesabı (Büro)</td>
                      <td>Bağlanan posta kutusunun adresi (Gmail ya da Outlook / Microsoft 365), sağlayıcının verdiği erişim anahtarı (alan düzeyinde şifreli), verilen izin kapsamı</td>
                      <td>Onayladığınız iletilerin büronuzun adresinden gönderilmesi</td>
                      <td>m.5/2-c</td>
                    </tr>
                    <tr>
                      <td>Deneme kaydı</td>
                      <td>E-posta adresinizden türetilmiş, geri döndürülemez tuzlanmış özet (adresin kendisi değil)</td>
                      <td>Ücretsiz denemenin posta kutusu başına bir kez kullanılması</td>
                      <td>m.5/2-f meşru menfaat</td>
                    </tr>
                    <tr>
                      <td>Davet</td>
                      <td>Davet edilen meslektaşın e-posta adresi ve rolü</td>
                      <td>Ekip üyeliğinin kurulması</td>
                      <td>m.5/2-c; m.5/2-f</td>
                    </tr>
                    <tr>
                      <td>Talep ve yazışma</td>
                      <td>Bize yazdıklarınız; Partner görüşme talebinde açıklamanız ve tahmini kullanıcı sayısı</td>
                      <td>Talebin cevaplanması, teklif görüşmesi</td>
                      <td>m.5/2-c (sözleşme öncesi); m.5/2-f</td>
                    </tr>
                    <tr>
                      <td>Çerez tercihi</td>
                      <td>Çerez seçiminiz ve tarihi</td>
                      <td>Tercihinizin hatırlanması</td>
                      <td>m.5/2-c; m.5/2-f</td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <p>
                <strong>Tutmadıklarımız:</strong> adınız, büronuzun adı, adresiniz, telefonunuz, kimlik numaranız,
                vergi, fatura ve kart bilgileriniz. Size pazarlama e-postası da göndermeyiz. Ücretli abonelikte ödeme ve fatura işlemleri ödeme kuruluşunun kendi sayfasında yürür;
                bu bilgiler Mevzudar sistemlerine kaydedilmez. Müvekkillerinizin de yalnızca e-posta adresini,
                segmentini ve sabit listelerden seçilen profil etiketlerini (konu, sektör, lisans, dil) tutarız,
                adlarını tutmayız. Özel nitelikli kişisel veri (sağlık, ceza mahkûmiyeti, din,
                sendika üyeliği vb.) işlemeyiz.
              </p>
              <p>
                Google ile giriş yaptığınızda Google, profilinizdeki adı ve fotoğraf bağlantısını da gönderir. Bunlar
                yalnızca kimlik doğrulama altyapısının oturum kaydında durur; Mevzudar bunları kendi kayıtlarına
                almaz ve hiçbir yerde kullanmaz.
              </p>
            </>
          ),
        },
        {
          id: 'yapay-zeka',
          title: 'Yapay zekâ ve kişisel veri',
          content: (
            <p>
              Mevzuat özetleri bir yapay zekâ modeliyle üretilir. Modele giden tek girdi, kurumların kamuya açık
              olarak yayımladığı mevzuat metnidir. Sizin ya da büronuzun müvekkillerinin e-posta adresi veya
              başka bir kişisel verisi modele gönderilmez; bir müvekkile giden iletinin alıcı adresi, gönderim
              anında bizim sunucumuzda iletiye eklenir. Bu, sistemin değiştirilemez kurallarından biridir.
            </p>
          ),
        },
        {
          id: 'toplama-yontemi',
          title: 'Verileri nasıl topluyoruz',
          content: (
            <p>
              Elektronik ortamda ve otomatik yollarla: Google ile giriş yaptığınızda doğrulanan e-posta
              adresinizden; panelde yaptığınız işlemlerden; posta kutunuzu bağladığınızda Google’ın ya da
              Microsoft’un verdiği izinden; çerezlerden; ve bize yazdığınız e-postalardan.
            </p>
          ),
        },
        {
          id: 'aktarim',
          title: 'Kime aktarıyoruz',
          content: (
            <>
              <p>
                <strong>Yurt içinde:</strong> Kanunen yetkili kamu kurum ve kuruluşlarına, talep etmeleri ve
                hukuki dayanağın bulunması hâlinde; gizlilik yükümlülüğü altındaki hukuk ve mali müşavirlerimize,
                yalnızca gerektiği ölçüde.
              </p>
              <p>
                <strong>Yurt dışında:</strong> Hizmeti sunmak için yararlandığımız sağlayıcılara — veritabanı ve
                kimlik doğrulama için Supabase (verilerin tutulduğu bölge: Avrupa Birliği, Frankfurt), Google ile
                giriş, size gönderdiğimiz hizmet bildirimleri (Google Workspace) ve Gmail üzerinden gönderim için
                Google, büro Outlook / Microsoft 365 bağladıysa gönderim
                için Microsoft. Bu aktarımlar KVKK m.9 uyarınca, Kurulca ilan
                edilen standart sözleşmeler akdedilerek ve Kurula bildirilerek yapılır. Güncel liste, her
                sağlayıcıya hangi verinin gittiğiyle birlikte{' '}
                <Link href="/yasal/alt-isleyenler">Alt Veri İşleyenler</Link> sayfasındadır.
              </p>
              <p>Kişisel verilerinizi satmayız, reklam amacıyla kimseyle paylaşmayız.</p>
            </>
          ),
        },
        {
          id: 'saklama',
          title: 'Ne kadar saklıyoruz',
          content: (
            <>
              <p>
                Saklama süreleri sistemde veri olarak tanımlıdır ve her gece çalışan bir iş, süresi dolanları
                siler ya da anonimleştirir; her imha işlemi denetim kaydına yazılır.
              </p>
              <div className="legal-table">
                <table>
                  <thead>
                    <tr>
                      <th>Veri</th>
                      <th>Süre</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td>Hesap, üyelik ve bildirim tercihleri</td>
                      <td>Hesabınız açık kaldığı sürece; kapatıldığında silinir</td>
                    </tr>
                    <tr>
                      <td>Denetim kaydı</td>
                      <td>3 yıl (KVKK hesap verebilirlik)</td>
                    </tr>
                    <tr>
                      <td>Kabul edilmiş davetler</td>
                      <td>3 yıl</td>
                    </tr>
                    <tr>
                      <td>Kabul edilmemiş, süresi dolmuş ya da iptal edilmiş davetler</td>
                      <td>30 gün</td>
                    </tr>
                    <tr>
                      <td>Partner görüşme talepleri</td>
                      <td>3 yıl</td>
                    </tr>
                    <tr>
                      <td>Posta kutusu erişim anahtarı</td>
                      <td>Bağlantı kaldırılana kadar; kaldırıldığında iptal edilir</td>
                    </tr>
                    <tr>
                      <td>Deneme kaydı özeti</td>
                      <td>Süresiz — yalnızca geri döndürülemez özet; e-posta adresinin kendisi tutulmaz</td>
                    </tr>
                    <tr>
                      <td>Çerez tercihi</td>
                      <td>180 gün</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </>
          ),
        },
        {
          id: 'haklariniz',
          title: 'Haklarınız',
          content: (
            <>
              <p>KVKK m.11 uyarınca bize başvurarak:</p>
              <ol>
                <li>kişisel verinizin işlenip işlenmediğini öğrenme,</li>
                <li>işlenmişse buna ilişkin bilgi talep etme,</li>
                <li>işlenme amacını ve amacına uygun kullanılıp kullanılmadığını öğrenme,</li>
                <li>yurt içinde veya yurt dışında aktarıldığı üçüncü kişileri bilme,</li>
                <li>eksik veya yanlış işlenmişse düzeltilmesini isteme,</li>
                <li>KVKK m.7’deki şartlar çerçevesinde silinmesini veya yok edilmesini isteme,</li>
                <li>düzeltme, silme ve yok etme işlemlerinin aktarıldığı üçüncü kişilere bildirilmesini isteme,</li>
                <li>
                  münhasıran otomatik sistemlerle analiz edilmesi suretiyle aleyhinize bir sonucun ortaya çıkmasına
                  itiraz etme,
                </li>
                <li>kanuna aykırı işleme sebebiyle zarara uğramanız hâlinde zararın giderilmesini talep etme</li>
              </ol>
              <p>haklarına sahipsiniz.</p>
            </>
          ),
        },
        {
          id: 'basvuru',
          title: 'Nasıl başvurursunuz',
          content: (
            <p>
              Başvurunuzu yazılı olarak adresimize, KEP adresimize ya da sistemimizde kayıtlı e-posta adresinizden{' '}
              <a href={`mailto:${COMPANY.email}`}>{COMPANY.email}</a> adresine iletebilirsiniz. Başvurunuz en geç
              30 gün içinde ücretsiz sonuçlandırılır; işlem ayrıca bir maliyet gerektirirse Kurulca belirlenen
              tarife uygulanabilir. Başvuruda bulunması gereken bilgiler{' '}
              <Link href="/yasal/kvkk-basvuru">KVKK Başvuru Rehberi</Link>’ndedir. Başvurunuzun sonucundan memnun
              kalmazsanız Kişisel Verileri Koruma Kurulu’na şikâyet hakkınız saklıdır.
            </p>
          ),
        },
        {
          id: 'degisiklikler',
          title: 'Bu metindeki değişiklikler',
          content: (
            <p>
              İşlediğimiz veriler, amaçlar ya da aktarımlar değişirse bu metni güncelleriz ve güncelleme tarihini
              başa yazarız. Esaslı bir değişiklik olursa kullanıcılarımıza ayrıca e-postayla bildiririz.
            </p>
          ),
        },
      ]}
    />
  );
}
