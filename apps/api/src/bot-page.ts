import { sql } from 'drizzle-orm';
import type { Database } from '@mr/db';
import type { HttpResponse } from './unsubscribe.js';

/**
 * The page every request we make points at.
 *
 * `X-Crawler-Info` carries this URL on every fetch, which makes it the one part
 * of our identity an institution can check without asking us anything. It did
 * not exist. Every request to resmigazete.gov.tr and mevzuat.gov.tr so far has
 * named a page that does not answer - an identity claim with nothing behind it,
 * which is worse than none, because it looks like one.
 *
 * Written to be read by somebody in an institution's IT unit who has just found
 * our traffic in a log and wants to know, in this order: who is this, what are
 * they taking, how often, and how do I make it stop. Everything else is below
 * the fold.
 *
 * The facts come from the running system rather than from prose. The delay and
 * the concurrency are the values the fetcher actually enforces; the source list
 * is the table the scheduler reads. A page that describes intentions drifts from
 * the crawler within a month and then misleads the person it was written for.
 */

export interface BotPageDeps {
  db: Database;
  /** The address in the `From` header of every request. */
  contactEmail: string;
  /**
   * The exact value of the X-Crawler-Info header.
   *
   * Printed rather than described, so the reader can compare it character for
   * character with what is in their log and be certain this is the same crawler.
   */
  infoUrl: string;
  /** The user agent string we actually send. */
  userAgent: string;
  minDelayMs: number;
  maxConcurrencyPerDomain: number;
}

const STYLE =
  'font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;max-width:720px;' +
  'margin:56px auto;padding:0 24px;line-height:1.65;color:#1a1a1a';

const MUTED = 'color:#555;font-size:14px';

function escape(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

interface CrawledSource extends Record<string, unknown> {
  name_tr: string;
  domain: string;
  daily_request_budget: number;
}

/**
 * Renders the page.
 *
 * Public and uncached-by-us on purpose: an institution checking this while
 * deciding whether to block us should see the current answer, not one from
 * before we changed our rate.
 */
export async function botPage(deps: BotPageDeps): Promise<HttpResponse> {
  const rows = await deps.db.execute<CrawledSource>(sql`
    select name_tr, domain, daily_request_budget
      from sources
     where status = 'active'
     order by name_tr
  `);

  const seconds = Math.round(deps.minDelayMs / 1000);

  const sourceRows =
    rows.length === 0
      ? '<tr><td colspan="3" style="padding:8px 0">Şu anda hiçbir kaynak taranmıyor.</td></tr>'
      : rows
          .map(
            (s) =>
              `<tr><td style="padding:6px 16px 6px 0">${escape(s.name_tr)}</td>` +
              `<td style="padding:6px 16px 6px 0"><code>${escape(s.domain)}</code></td>` +
              `<td style="padding:6px 0">günde en fazla ${s.daily_request_budget} istek</td></tr>`,
          )
          .join('');

  // The circuit-breaker sentence below is a promise to every institution, and
  // its numbers are app.circuit_probe_delay (20260918170000): a probe after 30
  // minutes, then 1, 2, 4 hours, capped at 6. Until 2026-09-19 it said the
  // domain was left alone for 24 hours, which the half-open breaker made untrue.
  // Change one, change both. The quiet hours are app.is_quiet_hour.
  const body = `<!doctype html><html lang="tr"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Mevzudar tarayıcısı hakkında</title>
<meta name="robots" content="noindex">
</head>
<body style="${STYLE}">

<h1 style="font-size:22px;margin-bottom:4px">Mevzudar tarayıcısı</h1>
<p style="${MUTED};margin-top:0">Bu sayfayı, isteklerimizin <code>X-Crawler-Info</code>
başlığındaki adresi izleyerek bulmuş olabilirsiniz. Doğru yerdesiniz.</p>

<h2 style="font-size:17px;margin-top:32px">Kim olduğumuz</h2>
<p>Mevzudar, Türkiye'deki resmî mevzuat yayınlarını izleyip hukuk bürolarına
özetleyen bir yazılımdır. Kamuya açık yayınları okur; başka hiçbir şeye
dokunmaz.</p>

<h2 style="font-size:17px;margin-top:32px">Trafiğimizi nasıl tanırsınız</h2>
<p>Her isteğimizde şu iki başlık bulunur:</p>
<pre style="background:#f6f6f6;padding:12px 14px;border-radius:6px;overflow-x:auto;font-size:13px"><code>From: ${escape(deps.contactEmail)}
X-Crawler-Info: ${escape(deps.infoUrl)}</code></pre>
<p><strong>User-Agent'ımıza bakmayın; bizi <code>From</code> başlığından
tanıyın.</strong> User-Agent alanımız normal bir tarayıcı dizesidir:</p>
<pre style="background:#f6f6f6;padding:12px 14px;border-radius:6px;overflow-x:auto;font-size:13px"><code>${escape(deps.userAgent)}</code></pre>
<p style="${MUTED}">Bunu gizlenmek için yapmıyoruz — tam tersi. Ölçtük: bazı
güvenlik duvarları User-Agent içinde "bot" geçen istekleri okumadan düşürüyor.
Oraya kendimizi yazsaydık isteğimiz görünmez olurdu; kimliğimizi taşıyan
başlıklar da onunla birlikte kaybolurdu. Bu yüzden kimlik, düşürülmeyen
başlıklarda taşınıyor ve bu sayfa da onun için var.</p>

<h2 style="font-size:17px;margin-top:32px">Ne aldığımız ve ne sıklıkta</h2>
<table style="border-collapse:collapse;font-size:15px"><tbody>${sourceRows}</tbody></table>
<ul style="margin-top:16px">
  <li>Bir alan adına aynı anda <strong>${deps.maxConcurrencyPerDomain}</strong> istek;
      istekler arasında en az <strong>${seconds} saniye</strong> bekleriz.</li>
  <li><strong>7/24 taramayız.</strong> Yalnızca o kurumun yayın yaptığı saatlerde
      tararız; dışında yalnızca "pencere hâlâ doğru mu" diye seyrek bir yoklama
      yaparız ve gece 00:00–06:00 arası hiç istek yapmayız.</li>
  <li><code>429</code> veya <code>503</code> yanıtı verirseniz <code>Retry-After</code>
      başlığına uyar, o alan adına o gün için hızımızı yarıya düşürürüz.</li>
  <li>Üst üste hata alırsak o alan adını dondururuz. Yarım saat sonra durumu
      anlamak için <strong>tek bir</strong> deneme isteği yaparız; o da başarısız
      olursa bir sonraki deneme 1, 2, 4 saat sonra ve en fazla 6 saatte bir olur.
      Siteniz günlerce kapalı kalsa bile bizden günde birkaç istekten fazlası gelmez.</li>
  <li><code>ETag</code> / <code>Last-Modified</code> verirseniz koşullu istek
      yaparız; değişmediyse gövdeyi hiç indirmeyiz.</li>
  <li><code>robots.txt</code> dosyanıza uyarız. Dosya yoksa bunu izin saymayız.</li>
  <li>Sayfalarınızı çoğaltıp yayımlamayız; okuduğumuz metinden özet üretir,
      kaynağı adıyla ve bağlantısıyla belirtiriz.</li>
</ul>

<h2 style="font-size:17px;margin-top:32px">Durmamızı istiyorsanız</h2>
<p>Tek bir e-posta yeterli. Gerekçe belirtmeniz gerekmez.</p>
<p><a href="mailto:${escape(deps.contactEmail)}?subject=Tarama%20durdurma%20talebi"
   style="font-size:17px">${escape(deps.contactEmail)}</a></p>
<p>Talebinizi aldığımızda o kaynağı <strong>aynı iş günü içinde</strong>
kapatırız; kapatma tek kayıtla yapılır ve hemen etkilidir. Tamamen durmamızı
değil de yavaşlamamızı ya da yalnızca belirli saatlerde gelmemizi istiyorsanız
onu da yazabilirsiniz — bunlar ayarlanabilir değerlerdir.</p>
<p style="${MUTED}">Aynı adresten, hangi isteklerin bize ait olduğunu da
sorabilirsiniz: her isteğimizin zamanını, adresini ve aldığımız yanıtı
kaydediyoruz ve bu kaydı paylaşırız.</p>

<hr style="border:0;border-top:1px solid #e5e5e5;margin:36px 0 16px">
<p style="${MUTED}">Bu sayfadaki sayılar el yazısı değildir: çalışan sistemin
kendi ayarlarından ve kaynak listesinden üretilir. Hızımızı değiştirirsek burası
da değişir.</p>

</body></html>`;

  return {
    status: 200,
    contentType: 'text/html; charset=utf-8',
    body,
    headers: { 'Cache-Control': 'public, max-age=300' },
  };
}
