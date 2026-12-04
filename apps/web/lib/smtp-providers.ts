/**
 * The mail providers the connect-mailbox dialog offers, with their settings.
 *
 * A mirror of `SMTP_PROVIDER_PRESETS` in `packages/delivery/src/providers.ts`,
 * which is the authority: the API serves the same list from
 * `GET /ayarlar/posta`, and the worker sends through whatever the firm saved.
 * The copy exists because this app has no workspace dependencies - the same
 * arrangement as the pricing table, where `lib/product.ts` mirrors the `plans`
 * rows and `plan.live.test.ts` fails if the two disagree.
 *
 * `providers.test.ts` in `packages/delivery` holds them together: it reads this
 * file and fails if a host, port or encryption setting drifts. If you change one
 * list, change the other.
 */

export interface SmtpProvider {
  id: string;
  nameTr: string;
  hintTr: string;
  /** Empty when the host depends on the firm's own domain. */
  host: string;
  port: number;
  security: 'tls' | 'starttls';
  usernameIsAddress: boolean;
  noteTr: string;
  helpUrl: string;
}

export const SMTP_PROVIDERS: readonly SmtpProvider[] = [
  {
    id: 'google',
    nameTr: 'Gmail / Google Workspace',
    hintTr: 'Büronuzun adresi Google’da barınıyorsa',
    host: 'smtp.gmail.com',
    port: 465,
    security: 'tls',
    usernameIsAddress: true,
    noteTr:
      'Hesabın kendi şifresi çalışmaz. Google hesabınızda 2 adımlı doğrulamayı açıp 16 harfli bir ' +
      '“uygulama şifresi” oluşturun ve buraya onu yazın. Workspace kullanıyorsanız yöneticinizin ' +
      'uygulama şifrelerine izin vermiş olması gerekir.',
    helpUrl: 'https://support.google.com/mail/answer/185833',
  },
  {
    id: 'microsoft',
    nameTr: 'Outlook / Microsoft 365',
    hintTr: 'Büronuzun adresi Microsoft’ta barınıyorsa',
    host: 'smtp.office365.com',
    port: 587,
    security: 'starttls',
    usernameIsAddress: true,
    noteTr:
      'Microsoft 365’te SMTP kimlik doğrulaması (SMTP AUTH) kiracı genelinde kapalı gelir ve posta ' +
      'kutusu başına açılır: yöneticiniz Microsoft 365 yönetim merkezinden bu posta kutusu için ' +
      '“Kimliği doğrulanmış SMTP”yi etkinleştirmeli. Hesapta çok adımlı doğrulama varsa ayrıca ' +
      'uygulama şifresi gerekir.',
    helpUrl:
      'https://learn.microsoft.com/exchange/clients-and-mobile-in-exchange-online/authenticated-client-smtp-submission',
  },
  {
    id: 'yandex',
    nameTr: 'Yandex 360',
    hintTr: 'Türkiye’de kendi alan adını Yandex’te barındıran bürolar',
    host: 'smtp.yandex.com.tr',
    port: 465,
    security: 'tls',
    usernameIsAddress: true,
    noteTr:
      'Yandex’te “Posta istemcilerinden erişim” ayarının açık olması ve uygulama şifresi ' +
      'oluşturulması gerekir. Kullanıcı adı tam adrestir.',
    helpUrl: 'https://yandex.com/support/mail/mail-clients/others.html',
  },
  {
    id: 'hosting',
    nameTr: 'Kendi alan adınız (cPanel / Plesk)',
    hintTr: 'Posta kutunuz hosting firmanızda (Natro, Turhost, İhs, …)',
    host: '',
    port: 465,
    security: 'tls',
    usernameIsAddress: true,
    noteTr:
      'Sunucu adı genellikle mail.alanadiniz.com.tr ya da hosting firmanızın verdiği sunucudur; ' +
      'hosting panelinizde “E-posta hesapları → Bağlantı ayarları” altında yazar. 465 çalışmazsa ' +
      '587 + STARTTLS deneyin.',
    helpUrl: '',
  },
  {
    id: 'zoho',
    nameTr: 'Zoho Mail',
    hintTr: 'Zoho Workplace kullanan bürolar',
    host: 'smtp.zoho.eu',
    port: 465,
    security: 'tls',
    usernameIsAddress: true,
    noteTr:
      'Hesabınız Zoho’nun ABD bölgesindeyse sunucu smtp.zoho.com olur. İki adımlı doğrulama açıksa ' +
      'uygulamaya özel şifre oluşturun.',
    helpUrl: 'https://www.zoho.com/mail/help/zoho-smtp.html',
  },
  {
    id: 'yahoo',
    nameTr: 'Yahoo Mail',
    hintTr: '',
    host: 'smtp.mail.yahoo.com',
    port: 465,
    security: 'tls',
    usernameIsAddress: true,
    noteTr: 'Yahoo yalnızca uygulama şifresi kabul eder; hesap şifresi reddedilir.',
    helpUrl: 'https://help.yahoo.com/kb/SLN4724.html',
  },
  {
    id: 'icloud',
    nameTr: 'iCloud Mail',
    hintTr: '',
    host: 'smtp.mail.me.com',
    port: 587,
    security: 'starttls',
    usernameIsAddress: true,
    noteTr:
      'Apple Kimliğiniz için uygulamaya özel şifre oluşturun. Kullanıcı adı, @icloud.com adresinizdir.',
    helpUrl: 'https://support.apple.com/102654',
  },
  {
    id: 'custom',
    nameTr: 'Diğer (elle girin)',
    hintTr: 'Kurum sunucusu ya da listede olmayan bir sağlayıcı',
    host: '',
    port: 587,
    security: 'starttls',
    usernameIsAddress: false,
    noteTr:
      'Sağlayıcınızın “giden posta (SMTP)” ayarlarına bakın. 465 doğrudan TLS, 587 STARTTLS ' +
      'kullanır; ikisi de şifrenizi açıkta bırakmaz.',
    helpUrl: '',
  },
];

/** Falls back to `custom`, which is the row that asks for everything. */
export function providerById(id: string): SmtpProvider {
  return (
    SMTP_PROVIDERS.find((provider) => provider.id === id) ??
    (SMTP_PROVIDERS[SMTP_PROVIDERS.length - 1] as SmtpProvider)
  );
}
