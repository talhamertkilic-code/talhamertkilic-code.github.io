/**
 * What a lawyer has to do at their mail provider before the panel can send as
 * them - one provider at a time, in the provider's own words.
 *
 * The connect dialog used to show every field SMTP has and a paragraph per
 * provider. Correct, and useless to the people it is for: a lawyer does not
 * know what SMTP is, and does not need to. What they need is "open this page,
 * type this name, copy what appears, paste it here". The server, port and
 * encryption are ours to know; the dialog finds them from the address and
 * tries them itself.
 *
 * Each step has at most one button, and the button opens the provider's page
 * that step is about - not its help centre. The labels quote the provider's
 * Turkish interface where it has one, so the lawyer is looking for the same
 * words on both screens.
 *
 * `appPassword` decides two things: the password box's wording, and whether we
 * strip spaces from what is pasted. Google, Yahoo and Apple show app passwords
 * in groups of four, and a pasted "abcd efgh ijkl mnop" fails with "wrong
 * password" - the single most common mistake this flow had.
 */

export interface GuideStep {
  text: string;
  action?: { label: string; href: string };
}

export interface MailboxGuide {
  /** The provider, as the lawyer knows it. */
  nameTr: string;
  /** One line under "Adresiniz … hesabında" - why there are steps at all. */
  whyTr: string;
  steps: GuideStep[];
  /** A case that stops the steps working, said before it happens. */
  noteTr?: string;
  appPassword: boolean;
  passwordLabelTr: string;
  passwordHintTr: string;
  /** Said when the provider refuses the password, in its terms. */
  authFailureTr: string;
  /** A ready-made message for somebody else to act on - Microsoft 365's admin. */
  adminMessageTr?: (address: string) => string;
}

const APP_PASSWORD_HINT = 'Boşluklarla yapıştırabilirsiniz; biz sileriz.';

export const MAILBOX_GUIDES: Record<string, MailboxGuide> = {
  google: {
    nameTr: 'Google (Gmail / Google Workspace)',
    whyTr:
      'Google, hesabınızın kendi şifresiyle dışarıdan e-posta gönderilmesine izin vermez. Yalnızca bu iş için 16 harfli bir “uygulama şifresi” üretirsiniz. İki dakika sürer.',
    steps: [
      {
        text: 'Google hesabınızda “2 Adımlı Doğrulama” açık olmalı. Açıksa bu adımı geçin; değilse sayfadaki “2 Adımlı Doğrulamayı aç” düğmesiyle açın.',
        action: { label: '2 Adımlı Doğrulama sayfasını aç', href: 'https://myaccount.google.com/signinoptions/twosv' },
      },
      {
        text: '“Uygulama şifreleri” sayfasını açın. Google şifrenizi bir kez daha sorabilir.',
        action: { label: 'Uygulama şifreleri sayfasını aç', href: 'https://myaccount.google.com/apppasswords' },
      },
      { text: '“Uygulama adı” kutusuna Mevzudar yazın ve “Oluştur”a basın.' },
      { text: 'Açılan pencerede 16 harfli şifre görünür. Onu kopyalayıp aşağıdaki kutuya yapıştırın.' },
    ],
    noteTr:
      'Tarayıcınızda birden fazla Google hesabı açıksa, sayfanın sağ üstünde bu adresin seçili olduğundan emin olun. Sayfa “Aradığınız ayar hesabınızda kullanılamıyor” diyorsa ya 2 Adımlı Doğrulama kapalıdır ya da (şirket hesabında) Google Workspace yöneticiniz buna izin vermemiştir.',
    appPassword: true,
    passwordLabelTr: '16 harfli uygulama şifresi',
    passwordHintTr: APP_PASSWORD_HINT,
    authFailureTr:
      'Google şifreyi kabul etmedi. Hesabınızın kendi şifresini değil, “Uygulama şifreleri” sayfasında üretilen 16 harfli şifreyi yapıştırın. Şifrenin bu adresin hesabında üretildiğinden emin olun; emin değilseniz yenisini üretmek en hızlısıdır.',
  },

  microsoft: {
    nameTr: 'Microsoft 365',
    whyTr:
      'Microsoft 365’te dışarıdan e-posta gönderme izni her posta kutusu için ayrı açılır ve bunu büronuzun Microsoft 365 yöneticisi yapar (çoğu zaman bilişim firmanız). Bir kez yapılır.',
    steps: [
      {
        text: 'Yöneticinizden bu posta kutusu için “Kimliği doğrulanmış SMTP” ayarını açmasını isteyin. Aşağıdaki hazır mesajı kopyalayıp gönderebilirsiniz.',
      },
      {
        text: 'Hesabınıza girerken telefonunuza kod ya da bildirim geliyorsa bir “uygulama parolası” gerekir: Güvenlik bilgileri sayfasında “Oturum açma yöntemi ekle → Uygulama parolası” seçin, ad olarak Mevzudar yazın ve çıkan parolayı kopyalayın. Kod gelmiyorsa normal şifreniz yeterlidir.',
        action: { label: 'Güvenlik bilgileri sayfasını aç', href: 'https://mysignins.microsoft.com/security-info' },
      },
    ],
    noteTr:
      'Microsoft bu izni 2026 sonundan itibaren varsayılan olarak kapalı getirecek; yöneticiniz yine açabilir. “Uygulama parolası” seçeneği yoksa yöneticiniz bunu kapatmıştır; hazır mesaj bunu da soruyor.',
    appPassword: false,
    passwordLabelTr: 'Şifre ya da uygulama parolası',
    passwordHintTr: 'Telefonunuza kod geliyorsa uygulama parolası, gelmiyorsa normal şifreniz.',
    authFailureTr:
      'Microsoft girişi kabul etmedi. En sık iki sebep: yöneticiniz bu posta kutusu için “Kimliği doğrulanmış SMTP”yi henüz açmadı ya da hesabınızda iki adımlı doğrulama var ve uygulama parolası gerekiyor. Hazır mesajı yöneticinize gönderip onay gelince tekrar deneyin.',
    adminMessageTr: (address) =>
      `Merhaba,\n\nMevzudar'dan müvekkillerimize ${address} adresimizden e-posta göndermek istiyoruz. ` +
      `Bunun için şu iki ayar gerekiyor:\n\n` +
      `1. Microsoft 365 yönetim merkezi → Kullanıcılar → Etkin kullanıcılar → ${address} → Posta → ` +
      `“E-posta uygulamalarını yönet” → “Kimliği doğrulanmış SMTP” işaretli olsun.\n` +
      `2. Kiracıda “Güvenlik varsayılanları” açıksa şifreyle SMTP girişi engellenir; bu posta kutusu için ` +
      `SMTP AUTH'a izin veren bir yapılandırma gerekir. Hesapta çok adımlı doğrulama varsa uygulama ` +
      `parolasına izin verilmeli.\n\n` +
      `Sunucu: smtp.office365.com, port 587, STARTTLS.\n\nTeşekkürler.`,
  },

  yandex: {
    nameTr: 'Yandex',
    whyTr:
      'Yandex, hesap şifrenizle dışarıdan e-posta gönderilmesine izin vermez. Yalnızca bu iş için bir “uygulama şifresi” üretirsiniz.',
    steps: [
      {
        text: 'Yandex Mail ayarlarında “E-posta programları” bölümünü açın ve “Uygulama şifreleri ve OAuth tokenları ile” seçeneğini işaretleyip kaydedin.',
        action: { label: 'E-posta programları ayarını aç', href: 'https://mail.yandex.com.tr/#setup/client' },
      },
      {
        text: '“Uygulama şifreleri” sayfasında “Uygulama şifresi oluştur”a basın, tür olarak “Posta”yı seçin, ad olarak Mevzudar yazın.',
        action: { label: 'Uygulama şifreleri sayfasını aç', href: 'https://id.yandex.com.tr/security/app-passwords' },
      },
      { text: 'Görünen şifreyi kopyalayıp aşağıya yapıştırın. Yandex onu yalnızca bir kez gösterir.' },
    ],
    appPassword: true,
    passwordLabelTr: 'Uygulama şifresi',
    passwordHintTr: APP_PASSWORD_HINT,
    authFailureTr:
      'Yandex şifreyi kabul etmedi. Hesap şifresini değil, “Uygulama şifreleri” sayfasında “Posta” türüyle üretilen şifreyi yapıştırın ve “E-posta programları” ayarının kaydedildiğinden emin olun.',
  },

  zoho: {
    nameTr: 'Zoho Mail',
    whyTr:
      'Zoho hesabınızda iki adımlı doğrulama açıksa bu iş için ayrı bir şifre üretirsiniz; kapalıysa normal şifreniz yeterlidir.',
    steps: [
      {
        text: 'Girişte telefonunuza kod geliyorsa: “Uygulamaya özel şifreler” sayfasında “Yeni şifre oluştur”a basın, ad olarak Mevzudar yazın ve çıkan şifreyi kopyalayın.',
        action: { label: 'Uygulamaya özel şifreler sayfasını aç', href: 'https://accounts.zoho.eu/home#security/app_password' },
      },
      { text: 'Kod gelmiyorsa bu adımı geçin ve Zoho’ya girdiğiniz şifreyi yazın.' },
    ],
    appPassword: true,
    passwordLabelTr: 'Şifre ya da uygulamaya özel şifre',
    passwordHintTr: APP_PASSWORD_HINT,
    authFailureTr:
      'Zoho şifreyi kabul etmedi. Hesabınızda iki adımlı doğrulama açıksa normal şifre çalışmaz; “Uygulamaya özel şifreler” sayfasında üretilen şifreyi yapıştırın.',
  },

  yahoo: {
    nameTr: 'Yahoo Mail',
    whyTr: 'Yahoo, hesap şifrenizle dışarıdan e-posta gönderilmesine izin vermez; bu iş için bir uygulama şifresi üretirsiniz.',
    steps: [
      {
        text: 'Hesap güvenliği sayfasında “Uygulama şifresi oluştur”a basın ve ad olarak Mevzudar yazın.',
        action: { label: 'Uygulama şifresi sayfasını aç', href: 'https://login.yahoo.com/myaccount/security/app-password' },
      },
      { text: 'Görünen şifreyi kopyalayıp aşağıya yapıştırın.' },
    ],
    appPassword: true,
    passwordLabelTr: 'Uygulama şifresi',
    passwordHintTr: APP_PASSWORD_HINT,
    authFailureTr: 'Yahoo şifreyi kabul etmedi. Hesap şifresini değil, üretilen uygulama şifresini yapıştırın.',
  },

  icloud: {
    nameTr: 'iCloud Mail',
    whyTr: 'Apple, Apple hesabı şifrenizle dışarıdan e-posta gönderilmesine izin vermez; bu iş için “uygulamaya özel parola” üretirsiniz.',
    steps: [
      {
        text: 'Apple hesabı sayfasında “Oturum Açma ve Güvenlik → Uygulamaya Özel Parolalar”ı açın, “+” ile yeni parola oluşturun ve ad olarak Mevzudar yazın.',
        action: { label: 'Apple hesabı sayfasını aç', href: 'https://account.apple.com/account/manage' },
      },
      { text: 'Görünen parolayı kopyalayıp aşağıya yapıştırın.' },
    ],
    appPassword: true,
    passwordLabelTr: 'Uygulamaya özel parola',
    passwordHintTr: APP_PASSWORD_HINT,
    authFailureTr:
      'Apple parolayı kabul etmedi. Apple hesabı şifresini değil, “Uygulamaya Özel Parolalar”da üretilen parolayı yapıştırın.',
  },

  hosting: {
    nameTr: 'Hosting firmanız',
    whyTr:
      'Adresiniz bir hosting firmasında (ör. Natro, Turhost, Güzel Hosting) duruyor. Burada ayrıca şifre üretmeniz gerekmez: bu e-posta adresinin kendi şifresini yazarsınız, webmail’e girerken kullandığınız şifreyi.',
    steps: [
      { text: 'Bu adresin şifresini aşağıya yazın. Sunucu ayarlarını biz bulup deniyoruz.' },
      {
        text: 'Şifreyi bilmiyorsanız: hosting panelinize (cPanel ya da Plesk) girin, “E-posta Hesapları”nda bu adresin yanındaki “Şifre değiştir” ile yenisini belirleyin. Panele giremiyorsanız hosting firmanızı arayıp “e-posta şifremi sıfırlamak istiyorum” demeniz yeterli.',
      },
    ],
    appPassword: false,
    passwordLabelTr: 'E-posta şifresi',
    passwordHintTr: 'Webmail’e girerken kullandığınız şifre.',
    authFailureTr:
      'Sunucu şifreyi kabul etmedi. Webmail’e girdiğiniz şifreyi deneyin; bilmiyorsanız hosting panelinizden sıfırlayabilir ya da hosting firmanızdan isteyebilirsiniz.',
  },

  custom: {
    nameTr: 'Diğer',
    whyTr:
      'Sağlayıcınızı tanıyamadık. Bilişim firmanızdan ya da sağlayıcınızın yardım sayfasından “giden posta sunucusu (SMTP)” bilgisini alıp aşağıdaki gelişmiş ayarlara yazın.',
    steps: [],
    appPassword: false,
    passwordLabelTr: 'Şifre',
    passwordHintTr: 'Bu adresin e-posta şifresi.',
    authFailureTr: 'Sunucu kullanıcı adını ya da şifreyi kabul etmedi.',
  },
};

export function guideFor(providerId: string): MailboxGuide {
  return MAILBOX_GUIDES[providerId] ?? (MAILBOX_GUIDES['custom'] as MailboxGuide);
}

/** App passwords are shown in groups of four; the server wants them without. */
export function cleanPassword(providerId: string, value: string): string {
  return guideFor(providerId).appPassword ? value.replace(/\s+/g, '') : value;
}

