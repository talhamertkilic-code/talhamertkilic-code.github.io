import type { SmtpSecurity } from './smtp.js';

/**
 * The mail providers a Turkish law office actually runs on, with the settings
 * already filled in.
 *
 * This list is the whole difference between "connect your mailbox" being one
 * dropdown and being a support conversation. Every one of these has a help page
 * somewhere with the same five values on it, and every one of them words it
 * differently; a firm that has to find `smtp.office365.com` themselves will
 * paste `outlook.office365.com`, or the IMAP host, or the host with `:587` stuck
 * on the end - and each of those fails minutes later with an error about DNS.
 *
 * `custom` is the honest bottom of the list rather than an afterthought: a firm
 * whose mail is on its own hosting types four fields, and that firm was the one
 * the OAuth flow could not serve at all.
 *
 * The presets are defaults, not constraints. Nothing here is checked at send
 * time - the connection is whatever the firm saved - so a provider that changes
 * a host is a firm editing one field, not a release.
 */

export interface SmtpProviderPreset {
  id: string;
  nameTr: string;
  /** Which firm this is, in one line, so the right row is obvious at a glance. */
  hintTr: string;
  /** Empty when the host depends on the firm's own domain. */
  host: string;
  port: number;
  security: SmtpSecurity;
  /** True when the login is the address itself, which is most of them. */
  usernameIsAddress: boolean;
  /**
   * What this provider will refuse you for, said before it does.
   *
   * Every line here is a real failure with a misleading error message: Google
   * answers a normal password with "Username and Password not accepted", which
   * reads as a typo rather than as "you need an app password".
   */
  noteTr: string;
  /** The provider's own page, so the firm is not taking our word for it. */
  helpUrl: string;
}

export const SMTP_PROVIDER_PRESETS: readonly SmtpProviderPreset[] = [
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
    helpUrl: 'https://learn.microsoft.com/exchange/clients-and-mobile-in-exchange-online/authenticated-client-smtp-submission',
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

/** The preset a saved connection came from, for drawing the panel back. */
export function presetForHost(host: string): SmtpProviderPreset | null {
  const normalised = host.trim().toLowerCase();
  return (
    SMTP_PROVIDER_PRESETS.find((preset) => preset.host && preset.host === normalised) ?? null
  );
}
