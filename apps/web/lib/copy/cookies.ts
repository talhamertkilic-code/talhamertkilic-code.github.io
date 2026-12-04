import type { Locale } from '../i18n';
import { CONSENT_COOKIE, CONSENT_MAX_AGE_DAYS } from '../consent';

/**
 * The cookie notice, in three languages, in its own small module.
 *
 * It lives apart from the three landing-page dictionaries for one reason: the
 * notice is rendered by a client component in the root layout, which has no
 * locale of its own and must choose one at runtime. Importing `lib/copy` there
 * would put all three landing pages into the bundle of every page on the site
 * to read one sentence; this file is a few kilobytes and carries only what the
 * notice says. The dictionaries take their `cookies` slice from here, so there
 * is still one copy of each sentence.
 *
 * `categories` and `cookieText` are null in Turkish on purpose: the categories
 * and the cookie table are already written in Turkish in `lib/consent.ts`,
 * beside the cookies themselves, and a second Turkish copy would be the one
 * that goes stale.
 */

export interface CookieCopy {
  region: string;
  noticeBefore: string;
  policy: string;
  noticeAfter: string;
  /** The notice when nothing optional is in use (`ASKS_CONSENT` false): it informs, it does not ask. */
  noticeNecessaryOnly: string;
  ok: string;
  settings: string;
  reject: string;
  accept: string;
  title: string;
  description: string;
  titleNecessaryOnly: string;
  descriptionNecessaryOnly: string;
  close: string;
  lastChoice: (date: string) => string;
  rejectAll: string;
  save: string;
  acceptAll: string;
  hideDetail: string;
  detail: (n: number) => string;
  alwaysOn: string;
  basis: (basis: string) => string;
  none: string;
  moreInfo: string;
  kvkkNotice: string;
  categories: Record<string, { title: string; description: string; basis: string }> | null;
  cookieText: Record<string, { provider: string; purpose: string; duration: string }> | null;
}

export const COOKIE_COPY: Record<Locale, CookieCopy> = {
  tr: {
    region: 'Çerez bildirimi',
    noticeBefore: 'Sitemizde çerezler kullanıyoruz. Ayrıntılar için ',
    policy: 'Çerez Politikası',
    noticeAfter: '’na bakabilirsiniz.',
    noticeNecessaryOnly: 'Sitemiz yalnızca çalışması için gerekli çerezleri kullanır. Ayrıntılar için ',
    ok: 'Tamam',
    settings: 'Ayarlar',
    reject: 'Reddet',
    accept: 'Kabul et',
    title: 'Çerez ayarları',
    titleNecessaryOnly: 'Çerezler',
    description: 'Zorunlu çerezler her zaman açıktır. Diğerlerini dilediğiniz gibi açıp kapatabilirsiniz.',
    descriptionNecessaryOnly:
      'Sitemiz yalnızca çalışması için gerekli olanları kullanır; reklam ya da ölçüm çerezi yoktur. Aşağıda hangisinin ne işe yaradığını görebilirsiniz.',
    close: 'Kapat',
    lastChoice: (date: string) => `son tercih: ${date}`,
    rejectAll: 'Tümünü reddet',
    save: 'Seçimi kaydet',
    acceptAll: 'Tümünü kabul et',
    hideDetail: 'Ayrıntıyı gizle',
    detail: (n: number) => `Ayrıntı (${n} çerez)`,
    alwaysOn: 'her zaman açık',
    basis: (basis: string) => `hukuki sebep: ${basis}`,
    none: 'Bu kategoride şu anda hiçbir çerez ya da araç yok.',
    moreInfo: 'Ayrıntılı bilgi:',
    kvkkNotice: 'KVKK Aydınlatma Metni',
    categories: null,
    cookieText: null,
  },

  en: {
    region: 'Cookie notice',
    noticeBefore: 'We use cookies on this site. For the details see our ',
    policy: 'Cookie Policy',
    noticeAfter: '.',
    noticeNecessaryOnly: 'This site uses only the cookies it needs to work. For the details see our ',
    ok: 'OK',
    settings: 'Settings',
    reject: 'Reject',
    accept: 'Accept',
    title: 'Cookie settings',
    titleNecessaryOnly: 'Cookies',
    description: 'Essential cookies are always on. The rest you can turn on and off as you please.',
    descriptionNecessaryOnly:
      'This site uses only what it needs to work; there are no advertising or analytics cookies. Below is what each one does.',
    close: 'Close',
    lastChoice: (date: string) => `last choice: ${date}`,
    rejectAll: 'Reject all',
    save: 'Save choice',
    acceptAll: 'Accept all',
    hideDetail: 'Hide detail',
    detail: (n: number) => `Detail (${n} cookies)`,
    alwaysOn: 'always on',
    basis: (basis: string) => `legal basis: ${basis}`,
    none: 'There are no cookies or tools in this category at the moment.',
    moreInfo: 'More information:',
    kvkkNotice: 'KVKK Privacy Notice',
    categories: {
      necessary: {
        title: 'Essential cookies',
        description: 'Needed for the site to work; they cannot be turned off.',
        basis: 'KVKK art. 5/2-c (formation and performance of a contract) and art. 5/2-f (legitimate interest)',
      },
    },
    cookieText: {
      [CONSENT_COOKIE]: {
        provider: 'Mevzudar (first party)',
        purpose:
          'To remember that you closed the cookie notice (and your choice, if there is one), so it is not asked ' +
          'on every page. It holds only that and its date; it carries nothing that identifies you.',
        duration: `${CONSENT_MAX_AGE_DAYS} days`,
      },
      'mevzudar.session (yerel depolama)': {
        provider: 'Mevzudar (first party)',
        purpose:
          'To keep your session open once you have signed in. Not a cookie: a session token in your ' +
          "browser's own storage. It is not created for a visitor who does not sign in.",
        duration: 'Until you sign out; ends by itself after 30 days without use',
      },
    },
  },

  de: {
    region: 'Cookie-Hinweis',
    noticeBefore: 'Wir verwenden auf dieser Website Cookies. Einzelheiten finden Sie in der ',
    policy: 'Cookie-Richtlinie',
    noticeAfter: '.',
    noticeNecessaryOnly: 'Diese Website verwendet nur die Cookies, die sie zum Funktionieren braucht. Einzelheiten finden Sie in der ',
    ok: 'OK',
    settings: 'Einstellungen',
    reject: 'Ablehnen',
    accept: 'Annehmen',
    title: 'Cookie-Einstellungen',
    titleNecessaryOnly: 'Cookies',
    description: 'Notwendige Cookies sind immer an. Die übrigen können Sie nach Belieben ein- und ausschalten.',
    descriptionNecessaryOnly:
      'Diese Website verwendet nur, was sie zum Funktionieren braucht; es gibt keine Werbe- oder Analyse-Cookies. Unten sehen Sie, wozu jedes dient.',
    close: 'Schließen',
    lastChoice: (date: string) => `letzte Wahl: ${date}`,
    rejectAll: 'Alle ablehnen',
    save: 'Auswahl speichern',
    acceptAll: 'Alle annehmen',
    hideDetail: 'Details ausblenden',
    detail: (n: number) => `Details (${n} Cookies)`,
    alwaysOn: 'immer an',
    basis: (basis: string) => `Rechtsgrundlage: ${basis}`,
    none: 'In dieser Kategorie gibt es derzeit kein Cookie und kein Werkzeug.',
    moreInfo: 'Weitere Informationen:',
    kvkkNotice: 'KVKK-Informationstext',
    categories: {
      necessary: {
        title: 'Notwendige Cookies',
        description: 'Für den Betrieb der Website erforderlich; sie lassen sich nicht abschalten.',
        basis: 'KVKK Art. 5/2-c (Abschluss und Erfüllung eines Vertrags) und Art. 5/2-f (berechtigtes Interesse)',
      },
    },
    cookieText: {
      [CONSENT_COOKIE]: {
        provider: 'Mevzudar (erste Partei)',
        purpose:
          'Merkt sich, dass Sie den Cookie-Hinweis geschlossen haben (und gegebenenfalls Ihre Wahl), damit er nicht ' +
          'auf jeder Seite erscheint. Er enthält nur dies und das Datum; nichts, was Sie identifiziert.',
        duration: `${CONSENT_MAX_AGE_DAYS} Tage`,
      },
      'mevzudar.session (yerel depolama)': {
        provider: 'Mevzudar (erste Partei)',
        purpose:
          'Hält Ihre Sitzung offen, nachdem Sie sich angemeldet haben. Kein Cookie, sondern ein ' +
          'Sitzungstoken im lokalen Speicher Ihres Browsers. Bei Besuchern ohne Anmeldung entsteht er nicht.',
        duration: 'Bis zur Abmeldung; endet nach 30 Tagen ohne Nutzung von selbst',
      },
    },
  },
};
