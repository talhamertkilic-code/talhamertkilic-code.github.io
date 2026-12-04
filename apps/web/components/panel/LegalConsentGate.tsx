'use client';

import Link from 'next/link';
import { useState } from 'react';
import { LEGAL_HREFS, type LegalDocumentKey } from '@/lib/panel-data';

/**
 * The two texts that stand between signing in and using the panel.
 *
 * Until 2026-09-25 the KVKK notice was a link in the footer of the sign-in page
 * and the terms were "accepted by continuing" - a sentence next to a button.
 * Neither evidences anything. KVKK article 10 requires the data subject to be
 * informed and article 12 requires us to be able to show that they were, and
 * "it was on the website" is not a record of who read it.
 *
 * So it is a gate rather than a notice, and the gate is in three places at once,
 * which is the only arrangement that holds: the API refuses every authenticated
 * route with 451 until both are accepted, `app.pending_legal_documents` decides
 * what is outstanding, and this dialog is how somebody gets past it. A panel
 * that merely showed the dialog would be bypassed by the first person who
 * closed it.
 *
 * The two are not the same kind of act, and the dialog must not make them look
 * like one. The terms are a contract and are accepted. The KVKK notice is
 * information: the Board's principle decision 2026/347 (18.02.2026) says a
 * person is asked only to confirm having read it and been informed - never to
 * "accept" or "approve" it, which reads as consent - and that where explicit
 * consent is needed it goes under its own heading with its own statement. None
 * of our processing rests on explicit consent (the notice says so), so there is
 * no consent box here, and adding one would be the misleading request the
 * Board warns against. Hence two headings, two statements, two verbs.
 *
 * Not dismissible. There is no "later" button and no backdrop that closes it,
 * because there is nothing behind it to go back to - every request the panel
 * would make is refused until this is done. The way out that does exist is
 * signing out, and it is offered.
 */

const ORDER: LegalDocumentKey[] = ['kvkk_aydinlatma', 'kullanim_kosullari'];

/** What kind of act each statement is: being informed, or agreeing to a contract. */
const KIND: Record<LegalDocumentKey, { heading: string; statement: string }> = {
  kvkk_aydinlatma: {
    heading: 'Bilgilendirme',
    statement: 'KVKK Aydınlatma Metni’ni okudum, bilgilendirildim.',
  },
  kullanim_kosullari: {
    heading: 'Sözleşme',
    statement: 'Kullanım Koşulları’nı okudum ve kabul ediyorum.',
  },
  veri_isleme_sozlesmesi: {
    heading: 'Sözleşme',
    statement: 'Veri İşleyen Sözleşmesi’ni okudum ve kabul ediyorum.',
  },
};

/** What each text is, in one line, before the person opens it. */
const SUMMARY: Record<LegalDocumentKey, string> = {
  kvkk_aydinlatma:
    'Hangi kişisel verinizi işlediğimiz, neden ve ne kadar sakladığımız, kime aktardığımız ve ' +
    'KVKK m.11 haklarınız. Tuttuğumuz tek kimlik bilgisi giriş adınız ve şifrenizin geri ' +
    'çevrilemez özetidir; e-posta adresinizi istemiyoruz.',
  kullanim_kosullari:
    'Hizmetin kapsamı, paketler ve 5 günlük deneme, kurtarma kodunuz, sorumluluğun nerede ' +
    'başlayıp bittiği. Mevzudar hukuki danışmanlık vermez: her özet, onaylayan hukukçunun ' +
    'sorumluluğundadır.',
  veri_isleme_sozlesmesi:
    'Müvekkil verisi üzerinde büronuz veri sorumlusu, Mevzudar veri işleyendir.',
};

export function LegalConsentGate({
  pending,
  onAccept,
  onSignOut,
}: {
  pending: readonly LegalDocumentKey[];
  /** Records one acceptance against `POST /yasal/kabul`. Throws on failure. */
  onAccept: (document: LegalDocumentKey) => Promise<void>;
  onSignOut: () => void;
}) {
  const outstanding = ORDER.filter((document) => pending.includes(document));
  const [checked, setChecked] = useState<LegalDocumentKey[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (outstanding.length === 0) return null;

  const all = outstanding.every((document) => checked.includes(document));

  async function confirm(): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      // One at a time and in order: a partial failure must leave `pending`
      // saying exactly what is still outstanding, not guess from a batch.
      for (const document of outstanding) await onAccept(document);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Onay kaydedilemedi. Yeniden deneyin.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="yasal-kapi-baslik"
      className="fixed inset-0 z-50 flex items-end justify-center overflow-y-auto bg-ink-900/70 p-4 backdrop-blur-sm sm:items-center"
    >
      <div className="w-full max-w-[560px] rounded-card border border-black/10 bg-paper-100 p-6 shadow-[0_40px_120px_-40px_rgba(0,0,0,0.6)] sm:p-7">
        <p className="eyebrow text-seal-600">Devam etmeden önce</p>
        <h2 id="yasal-kapi-baslik" className="display mt-1.5 text-[22px] leading-[1.2] text-text-on-paper">
          Bilgilendirme ve kullanım koşulları
        </h2>
        <p className="mt-2.5 text-[13.5px] leading-[1.65] text-text-on-paper-muted">
          Hangi metnin hangi sürümünü ne zaman işaretlediğiniz kaydedilir. Metin değişirse yeniden
          sorulur.
        </p>

        <ul className="mt-5 space-y-3">
          {outstanding.map((document) => (
            <li key={document} className="rounded-xl border border-black/10 bg-white p-4">
              <p className="eyebrow mb-2.5 text-text-on-paper-muted">{KIND[document].heading}</p>
              <label className="flex items-start gap-3">
                <input
                  type="checkbox"
                  checked={checked.includes(document)}
                  onChange={(event) =>
                    setChecked((previous) =>
                      event.target.checked
                        ? [...previous, document]
                        : previous.filter((key) => key !== document),
                    )
                  }
                  className="mt-[3px] size-4 shrink-0 accent-[#1a1a1a]"
                />
                <span className="min-w-0">
                  <span className="block text-[13.5px] font-semibold text-text-on-paper">
                    {KIND[document].statement}
                  </span>
                  <span className="mt-1 block text-[12.5px] leading-[1.6] text-text-on-paper-muted">
                    {SUMMARY[document]}
                  </span>
                  <Link
                    href={LEGAL_HREFS[document]}
                    target="_blank"
                    rel="noreferrer"
                    className="mt-1.5 inline-block text-[12.5px] text-text-on-paper underline underline-offset-4"
                  >
                    Metnin tamamını aç
                  </Link>
                </span>
              </label>
            </li>
          ))}
        </ul>

        {error && (
          <p role="alert" className="mt-4 rounded-xl border border-seal-500/30 bg-seal-500/[0.06] px-4 py-3 text-[13px] text-text-on-paper">
            {error}
          </p>
        )}

        <div className="mt-6 flex flex-wrap items-center justify-end gap-3">
          <button
            type="button"
            onClick={onSignOut}
            className="text-[13px] text-text-on-paper-muted underline underline-offset-4 hover:text-text-on-paper"
          >
            Çıkış yap
          </button>
          <button
            type="button"
            disabled={!all || busy}
            onClick={() => void confirm()}
            className="rounded-full bg-ink-900 px-5 py-2.5 text-[14px] font-medium text-white transition-all duration-300 hover:-translate-y-0.5 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:translate-y-0"
          >
            {busy ? 'Kaydediliyor…' : 'Devam et'}
          </button>
        </div>

        <p className="mt-4 border-t border-black/8 pt-4 text-[12px] leading-[1.65] text-text-on-paper-muted">
          Müvekkillerinize e-posta göndermek için ayrıca{' '}
          <Link
            href={LEGAL_HREFS.veri_isleme_sozlesmesi}
            target="_blank"
            rel="noreferrer"
            className="text-text-on-paper underline underline-offset-4"
          >
            Veri İşleyen Sözleşmesi
          </Link>{' '}
          onaylanır. O, ilk müvekkili eklerken sorulur: müvekkil verisinin sorumlusu büronuzdur.
        </p>
      </div>
    </div>
  );
}
