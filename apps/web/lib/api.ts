/**
 * Talking to the API from the browser.
 *
 * Small on purpose. The panel still runs on the stand-in data in
 * `panel-data.ts` - wiring it to the API is a separate piece of work
 * (docs/canliya-cikis-kontrol-listesi.md) - so what goes through here is the
 * part that cannot be a stand-in: signing up, signing in, refreshing, signing
 * out, and accepting the legal texts. Those are the door.
 *
 * Where the tokens live, and why it is not a cookie. The API is a separate
 * origin (`NEXT_PUBLIC_API_ORIGIN`), so a cookie it sets is a third-party
 * cookie; Safari drops those and Chrome is following. `localStorage` is
 * readable by any script that gets onto this origin, which is the trade - and
 * the reason the access token lives fifteen minutes and the refresh token
 * rotates on every use, so a copy of either is worth less than it looks.
 */

export interface Session {
  accessToken: string;
  refreshToken: string;
  /** ISO. Refreshed a minute early, so a request never starts on a dead token. */
  expiresAt: string;
  username: string;
}

const STORAGE_KEY = 'mevzudar.session';

/**
 * Where the API is.
 *
 * Same resolution as the operations board: a build names it, and a development
 * box falls back to the API's default port. Empty in a static preview, and then
 * every call here fails with a sentence saying so rather than posting to the
 * site's own origin and getting an HTML 404 back.
 */
export function apiBase(): string {
  const configured =
    process.env.NEXT_PUBLIC_API_ORIGIN ??
    (typeof window !== 'undefined' && window.location.hostname === 'localhost'
      ? DEV_API_ORIGIN
      : '');
  const base = configured.replace(/\/+$/, '');

  // Never the page's own origin. The API is a different process on a different
  // port, so a base equal to this origin means nothing was configured - and the
  // consequence is not a 404 but something far worse: Next answers a POST to one
  // of its own page routes with 200 and an HTML body, `api()` used to read that
  // as an empty success, and the registration screen showed a recovery code for
  // an account that was never created. Measured in a browser on 2026-09-26: the
  // code appeared, the database had no such user.
  if (base && typeof window !== 'undefined' && base === window.location.origin) return '';

  return base;
}

export function loadSession(): Session | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Session) : null;
  } catch {
    // Private mode, cleared site data, a half-written value: no session, which
    // is the same as not being signed in and needs no special handling.
    return null;
  }
}

export function saveSession(session: Session): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
  } catch {
    // Nothing to do. The session lives for this page load and the person is
    // asked to sign in again on the next one.
  }
}

export function clearSession(): void {
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* see saveSession */
  }
}

/**
 * Sign out: this device forgets the session, and the API ends it.
 *
 * Until 2026-10-09 "Çıkış yap" only navigated to `/giris?cikis=1`, which said
 * "Oturumunuz bu cihazda kapandı" and did neither: the session stayed in local
 * storage, the next visit to /panel walked straight back in, and the refresh
 * token stayed live for thirty days - on what is often a shared office computer.
 *
 * The device forgets first, so a failed request cannot leave anyone signed in.
 * `POST /cikis` is idempotent and answers 200 for a token that is already dead;
 * when it cannot be reached the token is still gone from here, and it can no
 * longer be refreshed by anyone who does not already hold a copy.
 */
export async function signOut(): Promise<void> {
  const session = loadSession();
  clearSession();
  if (!session) return;
  try {
    await api('/cikis', { method: 'POST', auth: false, body: { yenilemeJetonu: session.refreshToken } });
  } catch {
    /* see above: this device has already forgotten it */
  }
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    /** The parsed body, for the fields the form needs (`alan`, `bekleyenMetinler`). */
    readonly body: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

/**
 * One request, with the session attached and refreshed when it has run out.
 *
 * The refresh happens here rather than in each caller because a token that
 * expires between two clicks is the ordinary case, not an error: fifteen
 * minutes is short by design.
 */

/**
 * Where the API listens during development.
 *
 * 3001 rather than its own default of 3000, because `next dev` takes 3000 and the
 * two cannot share it - which is exactly how the old fallback came to point at the
 * site itself. `.env.example` and the setup notes use the same number, and
 * `next.config.ts` passes `API_ORIGIN` through so one variable configures both
 * the rewrites and this.
 */
const DEV_API_ORIGIN = 'http://localhost:3001';
export async function api<T = Record<string, unknown>>(
  path: string,
  options: { method?: string; body?: unknown; auth?: boolean } = {},
): Promise<T> {
  const base = apiBase();
  if (!base) {
    throw new ApiError(0, 'Sunucu adresi yapılandırılmamış (NEXT_PUBLIC_API_ORIGIN).');
  }

  const headers: Record<string, string> = { 'Content-Type': 'application/json' };

  if (options.auth !== false) {
    const session = await liveSession();
    if (!session) throw new ApiError(401, 'Oturumunuz sona ermiş. Yeniden giriş yapın.');
    headers['Authorization'] = `Bearer ${session.accessToken}`;
  }

  let response: Response;
  try {
    response = await fetch(`${base}${path}`, {
      method: options.method ?? 'GET',
      headers,
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    });
  } catch {
    throw new ApiError(0, 'Sunucuya ulaşılamadı. Bağlantınızı kontrol edip yeniden deneyin.');
  }

  const text = await response.text();

  /**
   * A 200 that is not our JSON is not a success.
   *
   * This used to swallow a parse failure and return `{}`, so any endpoint that
   * answered with HTML - a proxy error page, a login wall, or this site's own
   * Next.js page route answering a POST - was read as an empty success. The
   * registration screen then showed the caller a one-time recovery code it had
   * never been given, for an account that did not exist. A body we cannot read is
   * an error, whatever the status line says.
   */
  let body: Record<string, unknown>;
  try {
    body = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    throw new ApiError(
      response.status,
      'Sunucudan beklenen yanıt gelmedi. Sunucu adresi yanlış yapılandırılmış olabilir.',
      { govde: text.slice(0, 200) },
    );
  }

  if (!response.ok) {
    const message =
      typeof body['error'] === 'string' ? body['error'] : `İstek başarısız (${response.status}).`;
    throw new ApiError(response.status, message, body);
  }

  return body as T;
}

/** The stored session, refreshed if the access token has run out or is about to. */
async function liveSession(): Promise<Session | null> {
  const session = loadSession();
  if (!session) return null;

  // A minute of margin: a token that expires mid-flight fails a request the
  // person has already waited for.
  if (new Date(session.expiresAt).getTime() - Date.now() > 60_000) return session;

  try {
    const refreshed = await api<{
      erisimJetonu: string;
      erisimJetonuBitis: string;
      yenilemeJetonu: string;
    }>('/oturum/yenile', {
      method: 'POST',
      auth: false,
      body: { yenilemeJetonu: session.refreshToken },
    });

    const next: Session = {
      accessToken: refreshed.erisimJetonu,
      refreshToken: refreshed.yenilemeJetonu,
      expiresAt: refreshed.erisimJetonuBitis,
      username: session.username,
    };
    saveSession(next);
    return next;
  } catch (error) {
    // A dropped connection, a rate limit or a server error says nothing about
    // the token, which is still good. Until 2026-10-09 those cleared the session
    // too, so a second without a network signed the person out - not what the
    // cookie policy promises ("until you sign out").
    if (error instanceof ApiError && isTransient(error.status)) throw error;
    // The refresh token was spent, revoked, or reused by somebody else - in
    // which case the API has just ended every session on the account. Either
    // way the answer is the same: sign in again.
    clearSession();
    return null;
  }
}

/** Unreachable, rate-limited or failing on the server's side: try again later, keep the session. */
function isTransient(status: number): boolean {
  return status === 0 || status === 429 || status >= 500;
}

/** What every successful sign-in and registration returns. */
export interface SessionResponse {
  erisimJetonu: string;
  erisimJetonuBitis: string;
  yenilemeJetonu: string;
  kullanici: { id: string; kullaniciAdi: string };
}

export function sessionFrom(response: SessionResponse): Session {
  return {
    accessToken: response.erisimJetonu,
    refreshToken: response.yenilemeJetonu,
    expiresAt: response.erisimJetonuBitis,
    username: response.kullanici.kullaniciAdi,
  };
}
