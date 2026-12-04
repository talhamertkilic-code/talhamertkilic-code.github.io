import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, api, apiBase } from './api';

/**
 * What the browser does with an answer that is not ours.
 *
 * This file exists because of one measured failure. The client's development
 * fallback pointed at `http://localhost:3000`, which is the site's own origin -
 * both the site and the API default to port 3000 and cannot share it. So a
 * registration POST went to a Next.js page route, Next answered **200** with an
 * HTML body, and `api()` read a parse failure as an empty success. The screen then
 * showed a one-time recovery code, with nothing in it, for an account that had
 * never been created. Checked in the database afterwards: no such user, no such
 * firm.
 *
 * Nothing about that was a 404. It was a success the code invented, which is the
 * class of bug worth a test rather than a fix.
 */

const ORIGIN = 'https://panel.mevzudar.test';

function mockFetch(body: string, init: { status?: number; ok?: boolean } = {}): void {
  const status = init.status ?? 200;
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      Promise.resolve({
        ok: init.ok ?? (status >= 200 && status < 300),
        status,
        text: async () => body,
      }),
    ),
  );
}

beforeEach(() => {
  vi.stubGlobal('window', {
    location: { origin: ORIGIN, hostname: 'panel.mevzudar.test' },
    localStorage: { getItem: () => null, setItem: () => undefined, removeItem: () => undefined },
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env['NEXT_PUBLIC_API_ORIGIN'];
});

describe('where the browser sends its calls', () => {
  it('uses the configured origin, without a trailing slash', () => {
    process.env['NEXT_PUBLIC_API_ORIGIN'] = 'https://api.mevzudar.test/';
    expect(apiBase()).toBe('https://api.mevzudar.test');
  });

  /**
   * The API is a different process on a different port. A base equal to this
   * origin means nothing was configured, and posting there is how the empty
   * success above happened - so it is refused as unconfigured instead.
   */
  it('refuses to post to the page it is served from', () => {
    process.env['NEXT_PUBLIC_API_ORIGIN'] = ORIGIN;
    expect(apiBase()).toBe('');
  });

  it('says so plainly when nothing is configured', async () => {
    process.env['NEXT_PUBLIC_API_ORIGIN'] = ORIGIN;
    await expect(api('/kayit', { method: 'POST', auth: false })).rejects.toThrow(
      /yapılandırılmamış/i,
    );
  });
});

describe('what counts as a successful answer', () => {
  it('reads our JSON', async () => {
    process.env['NEXT_PUBLIC_API_ORIGIN'] = 'https://api.mevzudar.test';
    mockFetch(JSON.stringify({ kurtarmaKodu: 'ABCDE-FGHJK-MNPQR-STVWX-YZ012' }));

    const body = await api<{ kurtarmaKodu: string }>('/kayit', { method: 'POST', auth: false });
    expect(body.kurtarmaKodu).toBe('ABCDE-FGHJK-MNPQR-STVWX-YZ012');
  });

  /**
   * The one that mattered. Before 2026-09-26 this resolved to `{}` and the caller
   * carried on as though an account existed.
   */
  it('refuses an HTML page answered with 200', async () => {
    process.env['NEXT_PUBLIC_API_ORIGIN'] = 'https://api.mevzudar.test';
    mockFetch('<!DOCTYPE html><html><body>Mevzudar</body></html>');

    await expect(api('/kayit', { method: 'POST', auth: false })).rejects.toBeInstanceOf(ApiError);
    await expect(api('/kayit', { method: 'POST', auth: false })).rejects.toThrow(
      /beklenen yanıt gelmedi/i,
    );
  });

  it('refuses any 200 whose body is not JSON at all', async () => {
    process.env['NEXT_PUBLIC_API_ORIGIN'] = 'https://api.mevzudar.test';
    mockFetch('Gateway Timeout');

    await expect(api('/giris', { method: 'POST', auth: false })).rejects.toThrow(
      /beklenen yanıt gelmedi/i,
    );
  });

  it('still treats an empty body as an empty success, which some routes return', async () => {
    process.env['NEXT_PUBLIC_API_ORIGIN'] = 'https://api.mevzudar.test';
    mockFetch('');

    await expect(api('/cikis', { method: 'POST', auth: false })).resolves.toEqual({});
  });

  it('carries the API sentence out of an error response', async () => {
    process.env['NEXT_PUBLIC_API_ORIGIN'] = 'https://api.mevzudar.test';
    mockFetch(JSON.stringify({ error: 'Bu giriş adı kullanılıyor.', alan: 'kullaniciAdi' }), {
      status: 409,
    });

    const failure = await api('/kayit', { method: 'POST', auth: false }).catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(ApiError);
    expect((failure as ApiError).message).toBe('Bu giriş adı kullanılıyor.');
    expect((failure as ApiError).body['alan']).toBe('kullaniciAdi');
  });

  /** An HTML error page from a proxy is the same problem wearing a 502. */
  /**
   * The session survives a dropped connection. A refresh that never reached the
   * API, or reached it while it was failing, says nothing about the token - and
   * clearing it there signed the person out for a second without a network.
   */
  it.each([
    ['unreachable', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['a server error', () => Promise.resolve({ ok: false, status: 503, text: async () => '{"error":"x"}' })],
  ])('keeps the stored session when the refresh is %s', async (_label, answer) => {
    process.env['NEXT_PUBLIC_API_ORIGIN'] = 'https://api.mevzudar.test';
    const expired = JSON.stringify({
      accessToken: 'a', refreshToken: 'r', expiresAt: '2020-01-01T00:00:00Z', username: 'avukat',
    });
    const removeItem = vi.fn();
    vi.stubGlobal('window', {
      location: { origin: ORIGIN, hostname: 'panel.mevzudar.test' },
      localStorage: { getItem: () => expired, setItem: () => undefined, removeItem },
    });
    vi.stubGlobal('fetch', vi.fn(answer));

    await expect(api('/ben')).rejects.toBeInstanceOf(ApiError);
    expect(removeItem).not.toHaveBeenCalled();
  });

  it('ends the session when the API refuses the refresh token', async () => {
    process.env['NEXT_PUBLIC_API_ORIGIN'] = 'https://api.mevzudar.test';
    const expired = JSON.stringify({
      accessToken: 'a', refreshToken: 'r', expiresAt: '2020-01-01T00:00:00Z', username: 'avukat',
    });
    const removeItem = vi.fn();
    vi.stubGlobal('window', {
      location: { origin: ORIGIN, hostname: 'panel.mevzudar.test' },
      localStorage: { getItem: () => expired, setItem: () => undefined, removeItem },
    });
    mockFetch('{"error":"Oturum geçersiz."}', { status: 401 });

    await expect(api('/ben')).rejects.toThrow(/Oturumunuz sona ermiş/);
    expect(removeItem).toHaveBeenCalledWith('mevzudar.session');
  });

  it('does not mistake a proxy error page for an API error message', async () => {
    process.env['NEXT_PUBLIC_API_ORIGIN'] = 'https://api.mevzudar.test';
    mockFetch('<html><head><title>502 Bad Gateway</title></head></html>', { status: 502 });

    await expect(api('/kayit', { method: 'POST', auth: false })).rejects.toThrow(
      /beklenen yanıt gelmedi/i,
    );
  });
});
