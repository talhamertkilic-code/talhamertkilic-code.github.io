/**
 * A firm's first day, in a real browser, against a running site and API.
 *
 * Not part of `npm run test`: it needs both servers up and it writes a real firm
 * to whatever database the API is pointed at. Run it deliberately:
 *
 *   # terminal 1
 *   API_PORT=3001 npm run api:dev
 *   # terminal 2
 *   cd apps/web && API_ORIGIN=http://localhost:3001 npx next dev -p 3000
 *   # terminal 3
 *   npm run e2e:panel
 *
 * It exists because three real bugs were invisible to 1,572 unit tests and a
 * browser found all three in one pass (2026-09-26):
 *
 *   - `apiBase()` fell back to the site's own origin, so registration POSTed to a
 *     Next page route, which answered **200** with HTML;
 *   - `api()` read that unparseable 200 as an empty success, so the screen showed
 *     a one-time recovery code for an account that was never created;
 *   - the API sent no CORS headers, so once the base was corrected every call from
 *     the panel was blocked at the preflight - nothing in the panel could have
 *     worked in production.
 *
 * None of those is reachable without a browser, which is why this is kept rather
 * than thrown away. The unit tests that now pin the same failures are in
 * `apps/web/lib/api.test.ts`.
 *
 * Method is the webapp-testing skill's: navigate, wait for networkidle, read the
 * rendered DOM, then act on what is actually there. Node Playwright rather than
 * Python because this repository already depends on Playwright.
 *
 * No paid model is called: crawling and summarising belong to the worker and
 * `PAID_WORK_PAUSED` leaves them alone.
 *
 * It leaves a firm behind. Close it afterwards the way the product does -
 * `app.close_account` - rather than deleting rows, or point it at a throwaway
 * database.
 */
import { createRequire } from 'node:module';

// Resolved from this file rather than hard-coded, so the script travels.
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const SITE = process.env['E2E_SITE'] ?? 'http://localhost:3000';
// The API is reached through the page's own fetch, from the browser, because that
// is the call this script exists to test. The one direct call - asking whether a
// signed-out refresh token still works - is also made from inside the page.
const API = process.env['E2E_API'] ?? 'http://localhost:3001';
const stamp = Date.now().toString(36);
const user = `probe_e2e_${stamp}`;
const password = 'e2e-probe-sifresi-uzun-1';

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'GECTI' : 'KALDI'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ locale: 'tr-TR', viewport: { width: 1280, height: 1000 } });
const page = await context.newPage();

const consoleErrors = [];
const failedRequests = [];
const apiCalls = [];
page.on('console', (m) => {
  if (m.type() === 'error') consoleErrors.push(`${page.url()} :: ${m.text()}`);
});
page.on('requestfailed', (r) =>
  failedRequests.push(`${r.method()} ${r.url()} :: ${r.failure()?.errorText ?? ''}`),
);
page.on('response', (r) => {
  if (r.request().method() !== 'GET') apiCalls.push(`${r.request().method()} ${r.url()} -> ${r.status()}`);
});

async function visit(path) {
  const r = await page.goto(`${SITE}${path}`, { waitUntil: 'networkidle', timeout: 60_000 });
  return r?.status() ?? 0;
}

/**
 * Close the cookie notice: decline when it asks (an optional tool is
 * registered), or acknowledge when it only informs (necessary cookies only).
 */
async function settleCookies() {
  const reject = page.getByRole('button', { name: /^(Reddet|Tamam)$/ }).first();
  if (await reject.count()) {
    await reject.click().catch(() => {});
    await page.waitForTimeout(300);
  }
}

/** Pass the consent gate that stands in front of the panel. */
async function passLegalGate() {
  const gate = page.locator('[role="dialog"][aria-labelledby="yasal-kapi-baslik"]');
  if ((await gate.count()) === 0) return false;
  const boxes = await gate.locator('input[type="checkbox"]').all();
  for (const box of boxes) await box.check().catch(() => {});
  const go = gate.getByRole('button', { name: /^(Devam et|Onayla ve devam et)$/i }).first();
  if (await go.count()) {
    await go.click().catch(() => {});
    // Each acceptance is two round trips to the database (the texts, then the
    // record), so a fixed 700 ms failed against a remote one while the gate was
    // opening correctly. Wait for the gate itself instead.
    await gate.first().waitFor({ state: 'detached', timeout: 10_000 }).catch(() => {});
  }
  return true;
}

try {
  // -------------------------------------------------------------- registration
  await visit('/kayit?paket=solo&donem=monthly');

  // ------------------------------------------------------- the cookie notice
  // Necessary cookies only, so it informs and does not ask (2026-10-09): until
  // then it asked visitors to accept categories with nothing in them.
  const notice = page.getByRole('region', { name: 'Çerez bildirimi' });
  check('çerez notu yalnızca gerekli çerezleri söylüyor',
    /yalnızca çalışması için gerekli/i.test((await notice.textContent().catch(() => '')) ?? ''));
  check('çerez notunda boş bir onay sorusu yok',
    (await notice.getByRole('button', { name: /^Kabul et$/ }).count()) === 0);
  await settleCookies();
  const consentCookie = (await context.cookies()).find((c) => c.name === 'mz_cerez');
  check('"Tamam" notun görüldüğünü hatırlıyor', Boolean(consentCookie), consentCookie?.value ?? 'çerez yok');
  await visit('/kayit?paket=solo&donem=monthly');
  check('not ikinci sayfada yeniden çıkmıyor', (await notice.count()) === 0);

  await page.locator('#kullaniciAdi').fill(user);
  await page.locator('#sifre').fill(password);
  await page.locator('#sifreTekrar').fill(password);

  const submit = page.getByRole('button', { name: /Hesabı oluştur/i }).first();
  check('kayıt düğmesi bulundu', (await submit.count()) > 0);
  await submit.click();
  await page.waitForTimeout(8000);

  const after = (await page.locator('body').innerText()).replace(/\s+/g, ' ');
  // The code's shape, not the words around it. Matching "kurtarma kodu" reported a
  // pass on the run where nothing was created at all, because the page explains
  // the code before it has one - which is how the first pass missed the bug.
  const gotCode = /[0-9A-HJKMNP-TV-Z]{5}(-[0-9A-HJKMNP-TV-Z]{5}){4}/.test(after);
  const registerCall = apiCalls.find((c) => c.includes('/kayit'));

  check('kayıt isteği bir sunucuya gitti', Boolean(registerCall), registerCall ?? 'hiç POST görülmedi');
  check('kayıt isteği API tarafina gitti (siteye degil)', Boolean(registerCall?.includes(':3001')),
    registerCall ?? '');
  check('kurtarma kodu bir kez gösterildi', gotCode, gotCode ? '' : after.slice(0, 220));

  // ------------------------------------------------------- the consent gate
  const status = await visit('/panel');
  check('panel açılıyor', status === 200, `HTTP ${status}`);
  await settleCookies();
  const gated = await passLegalGate();
  check('panele girişte hukuki onay isteniyor', gated);
  if (gated) {
    const stillGated = await page
      .locator('[role="dialog"][aria-labelledby="yasal-kapi-baslik"]')
      .count();
    check('onaylandıktan sonra kapı açılıyor', stillGated === 0);
  }

  // ------------------------------------------------------- the panel screens
  await visit('/panel/hesap');
  await settleCookies();
  await passLegalGate();
  const account = (await page.locator('body').innerText()).replace(/\s+/g, ' ');
  check('bildirim adresi alanı var', /Bildirim adresi/i.test(account));
  check('şifre değiştirme var', /Şifreyi değiştir/i.test(account));
  check('Google metni kalmadı', !/Google ile|Google hesab/i.test(account));

  const changeBtn = page.getByRole('button', { name: /Şifreyi değiştir/i }).first();
  if (await changeBtn.count()) {
    await changeBtn.click({ timeout: 10_000 }).catch(() => {});
    await page.waitForTimeout(700);
    const dialog = (await page.locator('body').innerText()).replace(/\s+/g, ' ');
    check('şifre penceresi üç alan soruyor',
      /Şu anki şifreniz/i.test(dialog) && /Yeni şifre \(tekrar\)/i.test(dialog));
    // The button must stay refused until the fields agree.
    const confirm = page.getByRole('button', { name: /^Değiştir$/ }).first();
    if (await confirm.count()) {
      check('boş formda değiştirme düğmesi kapalı', await confirm.isDisabled());
    }
    await page.keyboard.press('Escape');
    await page.waitForTimeout(400);
  }

  await visit('/panel/ayarlar');
  await settleCookies();
  await passLegalGate();
  // The mailbox is a guide now (2026-10-01): the address first, then only the
  // steps for the provider it lives at. Every package has it since 2026-10-05,
  // so the Solo firm this script registers sees the guide too.
  const mailboxBtn = page.getByRole('button', { name: /^Posta kutusu bağla$/ }).first();
  if (await mailboxBtn.count()) {
    await mailboxBtn.click({ timeout: 10_000 }).catch(() => {});
    await page.waitForTimeout(900);
    const box = page.locator('dialog[open]').last();
    if (await box.locator('#posta-adres').count()) {
      check('posta penceresi önce yalnızca adresi soruyor', (await box.locator('input').count()) === 1);
      await box.locator('#posta-adres').fill('buro.deneme@gmail.com');
      await box.getByRole('button', { name: /^Devam$/ }).click();
      await page.waitForTimeout(2500);
      const d = (await box.innerText()).replace(/\s+/g, ' ');
      check('Gmail adresi tanınıp uygulama şifresi adımları gösteriliyor',
        /Google/.test(d) && /uygulama şifresi/i.test(d));
    }
    await page.keyboard.press('Escape');
    await page.waitForTimeout(400);
  }

  await visit('/panel/takip');
  await settleCookies();
  await passLegalGate();
  const watch = (await page.locator('body').innerText()).replace(/\s+/g, ' ');
  check('takip sayfası yeni bildirimi anlatıyor', /yürürlükteki metni değişirse/i.test(watch));
  check('takip sayfası adres koşulunu söylüyor', /Bildirim adresiniz/i.test(watch));

  // ------------------------------------------------------------------ sign in
  await visit('/giris');
  await settleCookies();
  await page.locator('input#kullaniciAdi, input[name="kullaniciAdi"]').first().fill(user);
  await page.locator('input[type="password"]').first().fill(password);
  const signInBtn = page.getByRole('button', { name: /Giriş yap|Gir$/i }).first();
  if (await signInBtn.count()) {
    await signInBtn.click();
    await page.waitForTimeout(6000);
    const signInCall = apiCalls.find((c) => c.includes('/giris'));
    check('giriş isteği API tarafina gitti', Boolean(signInCall?.includes(':3001')), signInCall ?? 'yok');
    check('giriş kabul edildi', Boolean(signInCall?.endsWith('-> 200')), signInCall ?? '');
  }

  // ----------------------------------------------------------------- sign out
  // Until 2026-10-09 "Çıkış yap" only navigated here and said the session had
  // ended; the session stayed in local storage and /panel walked straight back in.
  const before = await page.evaluate(() => window.localStorage.getItem('mevzudar.session'));
  check('girişten sonra oturum kaydı var', Boolean(before));
  await visit('/giris?cikis=1'); // the href of every "Çıkış yap" in the panel
  await page.waitForTimeout(1500);
  check('çıkış oturum kaydını siliyor',
    (await page.evaluate(() => window.localStorage.getItem('mevzudar.session'))) === null);
  check('çıkış sunucuda oturumu kapatıyor', apiCalls.some((c) => c.includes('/cikis') && c.endsWith('-> 200')),
    apiCalls.filter((c) => c.includes('/cikis')).join(', ') || 'POST /cikis görülmedi');
  if (before) {
    const { refreshToken } = JSON.parse(before);
    const status = await page.evaluate(async ([api, token]) => {
      const r = await fetch(`${api}/oturum/yenile`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ yenilemeJetonu: token }),
      });
      return r.status;
    }, [API, refreshToken]);
    check('çıkıştan sonra eski yenileme jetonu işe yaramıyor', status === 401, `HTTP ${status}`);
  }
  await visit('/panel');
  await page.waitForTimeout(2000);
  check('çıkıştan sonra panel girişe yönlendiriyor', page.url().includes('/giris'), page.url());
} finally {
  console.log('\n--- konsol hataları ---');
  console.log(consoleErrors.length === 0 ? '(yok)' : [...new Set(consoleErrors)].slice(0, 12).join('\n'));
  console.log('\n--- başarısız istekler ---');
  console.log(failedRequests.length === 0 ? '(yok)' : [...new Set(failedRequests)].slice(0, 12).join('\n'));
  console.log('\n--- tarayıcıdan çıkan POST/PUT ---');
  console.log(apiCalls.length === 0 ? '(yok)' : apiCalls.join('\n'));

  const failed = results.filter((r) => !r.ok);
  console.log(`\n=== ${results.length - failed.length}/${results.length} geçti ===`);
  for (const f of failed) console.log(`  KALDI: ${f.name}${f.detail ? ` (${f.detail})` : ''}`);
  console.log(`\nTEMIZLIK ICIN: ${user}`);
  await browser.close();
  if (failed.length > 0) process.exitCode = 1;
}
