/**
 * The opt-out endpoint.
 *
 * Turkish electronic-commerce law requires every commercial message to carry a
 * working way out, and Gmail and Yahoo have required one-click for bulk senders
 * since 2024. But the reason to build it carefully is simpler than either: the
 * mail goes out from the firm's own mailbox, so a reader who cannot find the way
 * out uses the spam button, and that lands on the firm's domain rather than ours.
 *
 * Since 2026-09-25 confirming it does more than stop the mail: it erases the
 * reader's record at the firm (`app.honour_unsubscribe`). That is why the
 * confirmation page says so before the button rather than after it - a link
 * that quietly deleted somebody's data would be the wrong kind of surprise, and
 * the KVKK transparency duty is not discharged by a link labelled "stop".
 *
 * Written as a pure-ish function over a method, a token and a body so it can be
 * tested without standing up a server. The HTTP plumbing is in server.ts.
 */

export interface UnsubscribeDeps {
  /** Injected rather than imported, so tests need no database. */
  honour: (token: string) => Promise<{ found: boolean; erased: boolean }>;
  log?: (event: Record<string, unknown>) => void;
}

export interface HttpResponse {
  status: number;
  contentType: string;
  body: string;
  headers?: Record<string, string>;
}

const PAGE_STYLE =
  'font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;max-width:520px;' +
  'margin:80px auto;padding:0 24px;line-height:1.6;color:#1a1a1a';

/**
 * The same answer whether the token exists or not.
 *
 * A different page for an unknown token turns this endpoint into an oracle for
 * checking whether an address is on a firm's client list - which is precisely
 * the fact the whole system is built to keep private. Nothing about the outcome
 * is revealed, and nothing needs to be: the person clicking already knows
 * whether they were subscribed.
 */
function confirmationPage(): HttpResponse {
  return {
    status: 200,
    contentType: 'text/html; charset=utf-8',
    body: `<!doctype html><html lang="tr"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Abonelik sonlandırıldı</title></head>
<body style="${PAGE_STYLE}">
<h1 style="font-size:20px">Abonelik sonlandırıldı ve kaydınız silindi</h1>
<p>Bu adrese artık mevzuat bülteni gönderilmeyecek ve e-posta adresiniz
büronun listesinden silindi.</p>
<p style="color:#666;font-size:14px">İşlem hemen geçerlidir ve geri alınamaz.
Adresinizin geri çevrilemez bir özeti, aynı adresin yeniden eklenip size
yazılmasını engellemek için saklanır; bu özet adresinizi içermez. Gönderilmiş
iletilerin kaydı, 6563 sayılı Kanun'un ispat yükü nedeniyle 3 yıl saklanır ve
içinde adınız ya da adresiniz bulunmaz.</p>
<p style="color:#666;font-size:14px">Yeniden bilgilendirme almak isterseniz
sizi bilgilendiren hukuk bürosuyla iletişime geçin; yeni bir onay gerekir.</p>
</body></html>`,
  };
}

/**
 * GET does not unsubscribe anybody.
 *
 * Mail clients, security gateways and link scanners fetch every URL in a message
 * before a human sees it. An endpoint that acted on GET would unsubscribe people
 * who never clicked anything, and the firm would only find out when a client
 * asked why the bulletins stopped.
 */
function confirmForm(token: string): HttpResponse {
  const safeToken = token.replace(/[^A-Za-z0-9_-]/g, '');
  return {
    status: 200,
    contentType: 'text/html; charset=utf-8',
    body: `<!doctype html><html lang="tr"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Aboneliği sonlandır</title></head>
<body style="${PAGE_STYLE}">
<h1 style="font-size:20px">Aboneliği sonlandır</h1>
<p>Mevzuat bültenlerini almayı bırakmak istediğinizi onaylıyor musunuz?</p>
<p style="color:#666;font-size:14px">Onayladığınızda e-posta adresiniz büronun
listesinden <strong>silinir</strong>. Bu işlem geri alınamaz.</p>
<form method="post" action="/abonelik/${safeToken}">
  <button type="submit" style="font-size:16px;padding:10px 18px;border:0;border-radius:6px;
    background:#1a1a1a;color:#fff;cursor:pointer">Evet, aboneliği sonlandır</button>
</form>
</body></html>`,
  };
}

function notFound(): HttpResponse {
  return {
    status: 404,
    contentType: 'text/plain; charset=utf-8',
    body: 'Bulunamadı',
  };
}

/** Tokens are the ones we generated; anything else is not worth a database call. */
const TOKEN_SHAPE = /^[A-Za-z0-9_-]{16,128}$/;

export function createUnsubscribeHandler(deps: UnsubscribeDeps) {
  const log = deps.log ?? (() => {});

  return async function handle(
    method: string,
    token: string,
  ): Promise<HttpResponse> {
    if (!TOKEN_SHAPE.test(token)) {
      // Shaped like nothing we issue. Answered exactly like a valid token so the
      // endpoint stays useless for probing, but without touching the database.
      return method === 'POST' ? confirmationPage() : confirmForm(token);
    }

    if (method === 'GET') return confirmForm(token);

    if (method !== 'POST') {
      return { ...notFound(), status: 405, headers: { Allow: 'GET, POST' } };
    }

    const result = await deps.honour(token);
    // The token is not logged: it is a bearer credential for one person's
    // subscription, and a log line is a copy of it. `erased` is, because a
    // found token that did not erase is the one outcome worth looking into.
    log({ event: 'unsubscribe', found: result.found, erased: result.erased });

    return confirmationPage();
  };
}
