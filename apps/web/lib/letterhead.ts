import type { Letterhead } from './export/article';

/**
 * The letterhead for exports, kept in this browser and nowhere else.
 *
 * A logo, the firm's name and a signature are what make an exported article
 * the firm's own - and they are a name, an address and a telephone number,
 * which the product does not hold (CLAUDE.md red line 6). So they are stored
 * where the firm already is: this browser's local storage, read when a Word
 * file or an article is built on this device. Nothing here is ever sent to the
 * API; another computer starts without it, and "Temizle" removes it.
 */

const KEY = 'mevzudar.antet.v1';

/** Fired on this page when the letterhead changes, so every reader re-reads it. */
export const LETTERHEAD_EVENT = 'mevzudar:antet';

/** A logo larger than this is a photograph, not a letterhead. */
export const MAX_LOGO_BYTES = 300 * 1024;

export const EMPTY_LETTERHEAD: Letterhead = { firmName: '', signature: '', logoDataUrl: null };

export function isEmpty(letterhead: Letterhead): boolean {
  return !letterhead.firmName.trim() && !letterhead.signature.trim() && !letterhead.logoDataUrl;
}

function isLetterhead(value: unknown): value is Letterhead {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v['firmName'] === 'string' &&
    typeof v['signature'] === 'string' &&
    (v['logoDataUrl'] === null || (typeof v['logoDataUrl'] === 'string' && /^data:image\/(png|jpeg);base64,/.test(v['logoDataUrl'])))
  );
}

/** The stored string, or '' - a value `useSyncExternalStore` can compare. */
export function readLetterheadRaw(): string {
  try {
    return window.localStorage.getItem(KEY) ?? '';
  } catch {
    return '';
  }
}

export function parseLetterhead(raw: string): Letterhead {
  if (!raw) return EMPTY_LETTERHEAD;
  try {
    const parsed: unknown = JSON.parse(raw);
    return isLetterhead(parsed) ? parsed : EMPTY_LETTERHEAD;
  } catch {
    return EMPTY_LETTERHEAD;
  }
}

export function loadLetterhead(): Letterhead {
  return parseLetterhead(readLetterheadRaw());
}

export function saveLetterhead(letterhead: Letterhead): boolean {
  try {
    if (isEmpty(letterhead)) window.localStorage.removeItem(KEY);
    else window.localStorage.setItem(KEY, JSON.stringify(letterhead));
    window.dispatchEvent(new Event(LETTERHEAD_EVENT));
    return true;
  } catch {
    // Private browsing, or storage turned off: the export still works, it just
    // has to be told the letterhead again next time.
    return false;
  }
}

/** A PNG or JPEG under the size limit, as a data URL - or the reason it is not one. */
export function readLogo(file: File): Promise<{ ok: true; dataUrl: string } | { ok: false; errorTr: string }> {
  if (file.type !== 'image/png' && file.type !== 'image/jpeg') {
    return Promise.resolve({ ok: false, errorTr: 'Logo PNG ya da JPEG olmalı.' });
  }
  if (file.size > MAX_LOGO_BYTES) {
    return Promise.resolve({ ok: false, errorTr: 'Logo en fazla 300 KB olabilir.' });
  }
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () =>
      resolve(typeof reader.result === 'string' ? { ok: true, dataUrl: reader.result } : { ok: false, errorTr: 'Dosya okunamadı.' });
    reader.onerror = () => resolve({ ok: false, errorTr: 'Dosya okunamadı.' });
    reader.readAsDataURL(file);
  });
}
