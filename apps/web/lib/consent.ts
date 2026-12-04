/**
 * Cookie consent, kept where the choice itself can be read on every page.
 *
 * The rules this follows are the KVKK Kurumu's "Çerez Uygulamaları Hakkında
 * Rehber" (2022) rather than a generic banner template:
 *
 * - Strictly necessary cookies need no consent, only disclosure. Everything
 *   else - analytics, marketing - needs açık rıza, given before the cookie is
 *   set, and nothing in those categories is pre-ticked.
 * - Refusing must be as easy as accepting: the two buttons sit side by side at
 *   the same size, and neither is the "real" one.
 * - The choice can be changed or withdrawn at any time, from a link that is on
 *   every page (the footer's "Çerez tercihleri").
 *
 * What the site actually sets today is small, and the registry below says so:
 * the necessary category and nothing else. Until 2026-10-09 it also listed an
 * analytics and a marketing category with no tool in either, and the banner
 * asked visitors to accept or refuse them - a choice that changed nothing. The
 * Board's principle decision 2026/347 calls consent asked where none is needed
 * misleading, so the empty categories went, and with nothing optional the notice
 * only informs (`ASKS_CONSENT`).
 *
 * Adding an analytics tool brings the question back by itself: add its category
 * here with its cookies, wrap its script in `<ConsentGate>` so it cannot load
 * before someone agreed, and the banner returns to Reddet / Kabul et.
 *
 * The choice lives in one first-party cookie, `mz_cerez`, holding a version,
 * two bits and a timestamp. No identifier, nothing sent anywhere: the cookie
 * that records a refusal must not become a way to recognise the person who
 * refused.
 */

export type OptionalCategory = 'analytics' | 'marketing';
export type ConsentCategory = 'necessary' | OptionalCategory;

export interface ConsentChoice {
  analytics: boolean;
  marketing: boolean;
  /** When the choice was made, so it can be re-asked after the retention period. */
  decidedAt: Date;
}

export const CONSENT_COOKIE = 'mz_cerez';
/** Bumped when a new category or tool changes what was agreed to; the banner then asks again. */
export const CONSENT_VERSION = 1;
/** Six months: long enough not to nag, short enough that a refusal is revisited. */
export const CONSENT_MAX_AGE_DAYS = 180;

/** Fired on `window` whenever the choice changes, so gated scripts can react. */
export const CONSENT_EVENT = 'mz:cerez-tercihi';
/** Fired to open the preferences dialog from anywhere - the footer link, the policy page. */
export const OPEN_PREFERENCES_EVENT = 'mz:cerez-tercihlerini-ac';

export interface CookieEntry {
  name: string;
  providerTr: string;
  purposeTr: string;
  durationTr: string;
}

export interface CategoryInfo {
  key: ConsentCategory;
  titleTr: string;
  descriptionTr: string;
  /** Legal basis, as the cookie policy states it. */
  basisTr: string;
  required: boolean;
  cookies: readonly CookieEntry[];
}

export const CATEGORIES: readonly CategoryInfo[] = [
  {
    key: 'necessary',
    titleTr: 'Zorunlu çerezler',
    descriptionTr: 'Sitenin çalışması için gereklidir; kapatılamaz.',
    basisTr: 'KVKK m.5/2-c (sözleşmenin kurulması ve ifası) ve m.5/2-f (meşru menfaat)',
    required: true,
    cookies: [
      {
        name: CONSENT_COOKIE,
        providerTr: 'Mevzudar (birinci taraf)',
        purposeTr:
          'Çerez bildirimini kapattığınızı (ve varsa tercihinizi) hatırlamak, böylece her sayfada yeniden ' +
          'sorulmaz. Yalnızca bunu ve tarihini tutar; sizi tanımlayan bir bilgi içermez.',
        durationTr: `${CONSENT_MAX_AGE_DAYS} gün`,
      },
      {
        // Not a cookie: the panel keeps the session in the browser's own storage
        // because the API is a separate origin and a cookie it set would be a
        // third-party cookie. Listed anyway - the duty is to say what is stored
        // on the visitor's device, and the storage mechanism is not the point.
        name: 'mevzudar.session (yerel depolama)',
        providerTr: 'Mevzudar (birinci taraf)',
        purposeTr:
          'Giriş yaptığınızda oturumunuzu açık tutmak. Çerez değil, tarayıcınızın yerel depolamasında ' +
          'tutulan oturum jetonudur; giriş yapmayan ziyaretçide oluşmaz.',
        // Each refresh issues a new thirty-day token (REFRESH_TOKEN_TTL_SECONDS),
        // so the limit is thirty days without use, not thirty days in all.
        durationTr: 'Çıkış yapana kadar; 30 gün hiç kullanılmazsa kendiliğinden biter',
      },
      {
        // lib/letterhead.ts. The firm's logo, name and signature never reach the
        // server (red line #6) - which means they sit on the device, and that is
        // exactly what this page exists to disclose.
        name: 'mevzudar.antet.v1 (yerel depolama)',
        providerTr: 'Mevzudar (birinci taraf)',
        purposeTr:
          'Panelde girdiğiniz büro logosu, büro adı ve imzayı (antet) dışa aktarımlarda kullanmak. ' +
          'Yalnızca tarayıcınızda durur, sunucumuza gönderilmez; antet girmeyen kullanıcıda oluşmaz.',
        durationTr: 'Siz antedi silene ya da tarayıcı verilerini temizleyene kadar',
      },
    ],
  },
];

/**
 * Whether there is anything to ask.
 *
 * True only when an optional category is registered with at least one cookie or
 * tool in it. Until then the notice says the site uses only what it needs to
 * work, with one button that closes it, and the preferences dialog lists what is
 * stored without switches that would switch nothing.
 */
export const ASKS_CONSENT = CATEGORIES.some((category) => !category.required && category.cookies.length > 0);

/** `1.10.1757750400` - version, analytics bit, marketing bit, seconds since epoch. */
export function serializeChoice(choice: Omit<ConsentChoice, 'decidedAt'>, now: Date = new Date()): string {
  const bits = `${choice.analytics ? 1 : 0}${choice.marketing ? 1 : 0}`;
  return `${CONSENT_VERSION}.${bits}.${Math.floor(now.getTime() / 1000)}`;
}

/**
 * The stored choice, or null when there is none worth honouring: absent,
 * malformed, written under an older version, or older than the retention
 * period. Every null means "ask again", which is the safe reading of doubt.
 */
export function parseChoice(raw: string | null | undefined, now: Date = new Date()): ConsentChoice | null {
  if (!raw) return null;
  const match = /^(\d+)\.([01])([01])\.(\d{9,11})$/.exec(raw);
  if (!match) return null;
  const [, version, analytics, marketing, seconds] = match;
  if (Number(version) !== CONSENT_VERSION) return null;
  const decidedAt = new Date(Number(seconds) * 1000);
  const ageDays = (now.getTime() - decidedAt.getTime()) / 86_400_000;
  if (ageDays > CONSENT_MAX_AGE_DAYS || ageDays < -1) return null;
  return { analytics: analytics === '1', marketing: marketing === '1', decidedAt };
}

export function readConsentCookie(cookieHeader: string): string | null {
  for (const part of cookieHeader.split(';')) {
    const [name, ...rest] = part.trim().split('=');
    if (name === CONSENT_COOKIE) {
      try {
        return decodeURIComponent(rest.join('='));
      } catch {
        return null;
      }
    }
  }
  return null;
}

/** Writes the choice and tells every listener on the page. Browser only. */
export function saveChoice(choice: Omit<ConsentChoice, 'decidedAt'>): void {
  const value = serializeChoice(choice);
  const secure = window.location.protocol === 'https:' ? '; Secure' : '';
  document.cookie = `${CONSENT_COOKIE}=${encodeURIComponent(value)}; Max-Age=${CONSENT_MAX_AGE_DAYS * 86_400}; Path=/; SameSite=Lax${secure}`;

  // Withdrawal has to undo what agreement allowed. First-party cookies in a
  // category that is now refused are expired here; a third party's own cookies
  // on its own domain are out of our reach, which the policy says in words.
  for (const category of CATEGORIES) {
    if (category.required || choice[category.key as OptionalCategory]) continue;
    for (const cookie of category.cookies) {
      document.cookie = `${cookie.name}=; Max-Age=0; Path=/`;
    }
  }

  window.dispatchEvent(new CustomEvent(CONSENT_EVENT));
}

export function openCookiePreferences(): void {
  window.dispatchEvent(new CustomEvent(OPEN_PREFERENCES_EVENT));
}
