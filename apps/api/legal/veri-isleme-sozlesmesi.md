# Veri İşleyen Sözleşmesi

Sürüm: 2026-10-09

Müvekkillerinizi kaydettiğinizde onların kişisel verisini sizin adınıza işleriz. Bu
sözleşme, 6698 sayılı KVKK m.12/2 uyarınca bu işlemenin çerçevesini, iki
tarafın yükümlülüklerini ve alınan güvenlik tedbirlerini yazılı hâle getirir.
Müvekkil kaydetmeden önce kabul edilir; kabul edilmeden veritabanı ilk
müvekkil kaydını reddeder.

## 1. Taraflar ve kuruluş {#taraflar}

- **Veri sorumlusu:** Mevzudar'da müvekkil kaydeden hukuk bürosu, avukatlık ortaklığı ya da avukat ("Büro"), hangi paketi kullanırsa kullansın.
- **Veri işleyen:** [doldurulacak: ticari unvan], [doldurulacak: adres] ("Mevzudar").

Sözleşme, Büro yöneticisinin panelde sözleşmeyi Büro adına onaylamasıyla
kurulur; ayrıca imza gerekmez. Kabul tarihi, kabul eden kullanıcı, sürüm ve
metnin SHA-256 özeti kayda geçer. Onaylamamak, Mevzudar'ın müvekkil gönderimi
dışındaki bölümlerinin kullanımını etkilemez.

## 2. Konu, amaç ve süre {#konu}

**Konu ve amaç:** Büro'nun onayladığı mevzuat özetlerinin, Büro'nun hedefleme
kurallarına göre seçilen müvekkillerine, Büro'nun kendi posta kutusundan
gönderilmesi. Mevzudar müvekkil verisini yalnızca bu amaçla, Büro adına ve
Büro'nun paneldeki talimatlarıyla işler. Büro'nun paneldeki işlemleri (kayıt,
hedefleme, onay, silme) Büro'nun talimatıdır.

**Süre:** Büro'nun aboneliği sürdüğü sürece. Sona ermesinden sonraki
yükümlülükler 12. maddededir.

## 3. İşlenen veriler ve ilgili kişiler {#veriler}

**İlgili kişiler:** Büro'nun müvekkilleri ve müvekkil kurumların Büro'ya
bildirilen çalışanları.

- İletişim: e-posta adresi
- Hedefleme: segment (yatırımcı / girişimci), ilgi konuları, sektör, lisans veya statü ve bildirim dili — yalnızca Mevzudar'ın sabit listelerinden seçilen etiketler
- Onay kaydı: onayın kaynağı, tarihi ve Büro'nun isterse yazdığı, onayın nerede durduğunu belirten kısa not
- Gönderim kaydı: hangi iletinin ne zaman gönderildiği ve gönderim durumu
- Abonelikten çıkma jetonu ve ret kaydı

**Müvekkilin adı, telefonu, adresi ve T.C. kimlik numarası tutulmaz;** şemada bu
alanlar yoktur. Onay notu dışında serbest metin alanı yoktur ve Büro bu nota
onayın yeri dışında bilgi yazmaz. Özel nitelikli kişisel veri işlenmez.
Müvekkil verisi yapay zekâ modellerine hiçbir aşamada gönderilmez; alıcı adresi
yalnızca gönderim anında Mevzudar'ın sunucusunda iletiye eklenir.

## 4. Büro'nun yükümlülükleri {#buro-yukumlulukleri}

1. Her müvekkil için işlemenin hukuki sebebinin ve gönderim dayanağının bulunmasını sağlamak; yalnızca gerçekten müvekkili olan ya da onayı bulunan adresleri kaydetmek — satın alınmış ya da toplanmış liste yüklenemez.
2. Müvekkillerini KVKK m.10 uyarınca aydınlatmak (Mevzudar bunun için bir [şablon](/yasal/muvekkil-aydinlatma-sablonu) sunar; metnin sorumluluğu Büro'dadır).
3. 6563 sayılı Kanun kapsamında gerekli onayları almak, kaydettiği onay kaynağının doğru olmasını sağlamak ve gerektiğinde İYS yükümlülüklerini yerine getirmek.
4. Gönderimlerin Avukatlık Kanunu m.55'teki reklam yasağına ve meslek kurallarına uygun olmasını sağlamak.
5. Girilen verinin doğru ve güncel olmasını sağlamak; gönderilen her metni okuyup onaylamak. Onay hem metni hem alıcı listesini kapsar.
6. Müvekkillerinden gelen KVKK m.11 başvurularını yanıtlamak.

## 5. Mevzudar'ın yükümlülükleri {#mevzudar-yukumlulukleri}

1. Veriyi yalnızca Büro'nun talimatıyla ve bu sözleşmedeki amaçla işlemek; kendi amacıyla ya da başka bir büro için kullanmamak.
2. Veriye erişen personelini yazılı gizlilik yükümlülüğü altına almak ve erişimi görevi gereği gerekenlerle sınırlamak.
3. 6. maddedeki teknik ve idari tedbirleri almak ve sürdürmek.
4. Büro'nun ilgili kişi başvurularını yanıtlayabilmesi için araç sağlamak: tek bir müvekkilin verisi panelden dışa aktarılabilir ve silinebilir.
5. Bir talimatın mevzuata aykırı olduğunu düşünürse Büro'yu gecikmeksizin bilgilendirmek.
6. Bir ilgili kişi doğrudan Mevzudar'a başvurursa başvuruyu yanıtlamadan gecikmeksizin Büro'ya iletmek.

## 6. Güvenlik tedbirleri {#guvenlik}

- Kiracı ayrımı veritabanında satır düzeyinde uygulanır; bir büro başka bir büronun kaydını göremez.
- Uygulama veritabanına yetkisi kısıtlı bir rolle bağlanır; bu kısıtın açık olduğu her açılışta doğrulanır.
- Aktarımda TLS; durağan hâlde disk düzeyinde şifreleme.
- Büro'nun posta kutusu şifresi ayrıca alan düzeyinde AES-256-GCM ile, Büro'nun kimliğine bağlanarak şifrelenir; anahtar veritabanından ayrı tutulur.
- Posta kutusu SMTP ile bağlanır; SMTP'nin okuma komutu olmadığından bu bağlantıyla posta kutusundaki iletiler okunamaz.
- Kim, ne zaman, hangi kayda ne yaptı: yalnızca eklenebilen denetim kaydı, 3 yıl.
- Uygulama kayıtlarına ve iş kuyruklarına e-posta adresi yazılmaz; kuyruk mesajları yalnızca kayıt kimliği taşır.

## 7. Meslek sırrı ve gizlilik {#gizlilik}

Mevzudar, Büro'nun avukatlık sırrını saklama yükümlülüğünü (Avukatlık Kanunu
m.36) bilerek hareket eder. Müvekkillerin kimliği, e-posta adresi ve bir
müvekkil ilişkisinin varlığı da gizli bilgi sayılır; Mevzudar bunları hiçbir
üçüncü kişiye açıklamaz. Bir kamu makamından müvekkil verisine ilişkin talep
gelirse, hukuken yasaklanmadıkça, talebi yerine getirmeden önce Büro'ya
bildirir ve yalnızca hukuken zorunlu olanı verir. Bu yükümlülük sözleşme sona
erdikten sonra da devam eder.

## 8. Alt veri işleyenler ve yurt dışına aktarım {#alt-isleyenler}

Mevzudar, [Alt Veri İşleyenler](/yasal/alt-isleyenler) sayfasında listelenen
sağlayıcılardan yararlanır ve onlara bu sözleşmedekinden az olmayan gizlilik ve
güvenlik yükümlülükleri yükler. Yeni bir alt işleyen eklenmeden en az 30 gün
önce Büro'ya panelde bildirilir; Büro haklı bir gerekçeyle itiraz ederse
sözleşmeyi ek bedel olmadan sona erdirebilir.

Müvekkil verisi, veritabanı sağlayıcısının Avrupa Birliği'ndeki (Frankfurt)
sunucularında tutulur. Bu aktarım KVKK m.9/4 uyarınca Kurulca ilan edilen
standart sözleşme akdedilerek ve beş iş günü içinde Kurula bildirilerek
yapılır. Veri yapay zekâ sağlayıcılarına aktarılmaz. Gönderimde ileti Büro'nun
kendi posta kutusundan, Büro'nun panelde tanımladığı SMTP sunucusu üzerinden
çıkar; bu sağlayıcıyı Büro seçer, Mevzudar'ın alt işleyeni değildir.

## 9. Veri ihlali bildirimi {#ihlal}

Mevzudar, müvekkil verisini etkileyen bir ihlali öğrendiğinde Büro'ya
gecikmeksizin ve en geç **24 saat** içinde bildirir; bildirimde ihlalin
niteliğini, etkilenen kayıtları ve kişi sayısını, olası sonuçlarını, alınan ve
alınacak tedbirleri belirtir. Kurul'a (Kurul kararıyla en geç 72 saat) ve
ilgili kişilere bildirim yükümlülüğü veri sorumlusu olarak Büro'dadır; Mevzudar
bunun için gereken bütün teknik bilgiyi sağlar.

## 10. Bilgi ve denetim {#denetim}

Büro, makul bir süre önceden bildirmek kaydıyla, bu sözleşmeye uyumu gösteren
bilgi ve belgeleri isteyebilir. Mevzudar; risk analizi, zafiyet taraması ve
sızma testi raporlarının özetlerini gizlilik yükümlülüğü altında paylaşır.

## 11. Abonelikten çıkma {#abonelikten-cikma}

Her müvekkil iletisinin altında tek tıkla abonelikten çıkma bağlantısı bulunur.
Müvekkil bu bağlantıyı açıp çıkışı onayladığında:

- aboneliği derhâl sona erer ve kuyrukta bekleyen iletileri iptal edilir,
- kişisel verisi sistemden silinir (adres, profil ve onay notu),
- adresinden türetilmiş tuzlanmış özet, aynı adresin yeniden eklenip yazılmasını engellemek için bastırma listesinde kalır; bu özet adresin kendisini içermez,
- gönderim kayıtları 6563 sayılı Kanun'un ispat yükü nedeniyle 3 yıl saklanır ve içlerinde ad ya da adres bulunmaz.

Büro bu işlemi geri alamaz; müvekkil yeniden eklenmek isterse yeni bir onay
gerekir.

## 12. Sözleşme sona erdiğinde {#sona-erme}

Abonelik sona erdiğinde (aboneliğin bitmesi ya da hesabın kapatılması):

- gönderim durur, müvekkil listesi dondurulur ve kimse tarafından kullanılamaz;
- müvekkil kişisel verisi **180 gün** sonra silinir — bu sürede abonelik yenilenirse liste olduğu gibi geri gelir; hesabını kapatan Büro'nun müvekkil verisi kapatma anında silinir;
- onay ve gönderim kayıtları **3 yıl** saklanır; kişiye ait iletişim verisi bu kayıtlardan ayrılır;
- Büro, sona ermeden önce müvekkil listesinin bir kopyasını isteyebilir.

## 13. İletişim {#iletisim}

Bu sözleşmeye ilişkin bildirimler için: infomevzudar@gmail.com ya da
[İletişim ve künye](/iletisim#kunye) sayfasındaki KEP adresimiz.
