'use client';

import { useState } from 'react';
import type { Letterhead } from '@/lib/export/article';
import { EMPTY_LETTERHEAD, readLogo, saveLetterhead } from '@/lib/letterhead';
import { usePanel } from './PanelContext';
import { useLetterhead } from './useLetterhead';

/**
 * The firm's look, split by where each part may live.
 *
 * The letterhead - logo, name, signature - is a name, an address and a
 * telephone number, which the product does not hold (CLAUDE.md red line 6). It
 * is kept in this browser and used for the website and Word exports built
 * here. What the server holds is the part that is not personal data: the
 * colour of the client emails, and when they go out.
 */

const WEEKDAYS = ['Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi', 'Pazar'];
const SWATCHES = ['#8a1c2b', '#1f4e79', '#1d5c4a', '#5b3a8c', '#1a1a1a'];

export function FirmIdentity() {
  const letterhead = useLetterhead();
  // Here rather than in the form: saving re-keys the form, and the message
  // saying it was saved has to outlive that.
  const [status, setStatus] = useState<string | null>(null);
  return (
    <>
      {/* Re-keyed by what is stored, so the form starts from it once the browser has read it. */}
      <LetterheadForm key={JSON.stringify(letterhead)} stored={letterhead} status={status} setStatus={setStatus} />
      <ClientEmailSettings />
    </>
  );
}

function LetterheadForm({
  stored,
  status,
  setStatus,
}: {
  stored: Letterhead;
  status: string | null;
  setStatus: (value: string | null) => void;
}) {
  const [draft, setDraft] = useState<Letterhead>(stored);
  const changed = JSON.stringify(draft) !== JSON.stringify(stored);

  return (
    <section id="antet" className="scroll-mt-24 rounded-card border border-black/8 bg-paper-50 p-6">
      <div className="flex flex-wrap items-center gap-2.5">
        <h2 className="display text-[18px] text-text-on-paper">Antet</h2>
        <span className="cite rounded-full border border-black/15 px-2 py-0.5 text-[10.5px] text-text-on-paper-muted">yalnızca bu tarayıcıda</span>
      </div>
      <p className="mt-1.5 max-w-[60ch] text-[13.5px] leading-[1.65] text-text-on-paper-muted">
        Web ve Word dışa aktarımlarına eklenir. Mevzudar’a gönderilmez; başka bir bilgisayarda yeniden girersiniz.
      </p>

      <div className="mt-5 grid gap-5 sm:grid-cols-[180px_minmax(0,1fr)]">
        <div>
          <p className="text-[12.5px] text-text-on-paper-muted">Logo</p>
          <div className="mt-1 flex h-[92px] items-center justify-center rounded-xl border border-dashed border-black/15 bg-white p-3">
            {draft.logoDataUrl ? (
              // A data URL read from this browser: nothing for next/image to optimise.
              // eslint-disable-next-line @next/next/no-img-element
              <img src={draft.logoDataUrl} alt="Logo önizlemesi" className="max-h-full max-w-full object-contain" />
            ) : (
              <span className="text-[12px] text-text-on-paper-muted">PNG ya da JPEG</span>
            )}
          </div>
          <div className="mt-2 flex gap-3 text-[12.5px]">
            <label className="cursor-pointer text-text-on-paper underline underline-offset-4">
              {draft.logoDataUrl ? 'Değiştir' : 'Logo seç'}
              <input
                type="file"
                accept="image/png,image/jpeg"
                className="sr-only"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (!file) return;
                  const read = await readLogo(file);
                  if (read.ok) {
                    setDraft((d) => ({ ...d, logoDataUrl: read.dataUrl }));
                    setStatus(null);
                  } else setStatus(read.errorTr);
                }}
              />
            </label>
            {draft.logoDataUrl && (
              <button type="button" onClick={() => setDraft((d) => ({ ...d, logoDataUrl: null }))} className="text-text-on-paper-muted underline underline-offset-4">
                Kaldır
              </button>
            )}
          </div>
        </div>

        <div className="space-y-3">
          <label className="block">
            <span className="text-[12.5px] text-text-on-paper-muted">Büro adı</span>
            <input
              value={draft.firmName}
              onChange={(e) => setDraft((d) => ({ ...d, firmName: e.target.value }))}
              maxLength={120}
              className="mt-1 w-full rounded-xl border border-black/10 bg-white px-3.5 py-2.5 text-[14px] text-text-on-paper focus:border-seal-500/40 focus:outline-none"
            />
          </label>
          <label className="block">
            <span className="text-[12.5px] text-text-on-paper-muted">İmza</span>
            <textarea
              value={draft.signature}
              onChange={(e) => setDraft((d) => ({ ...d, signature: e.target.value }))}
              rows={3}
              maxLength={600}
              placeholder={'Av. …\nAdres, telefon, web sitesi'}
              className="mt-1 w-full resize-y rounded-xl border border-black/10 bg-white px-3.5 py-2.5 text-[13.5px] text-text-on-paper placeholder:text-text-on-paper-muted/60 focus:border-seal-500/40 focus:outline-none"
            />
          </label>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={!changed}
          onClick={() => setStatus(saveLetterhead(draft) ? 'Kaydedildi, bu tarayıcıda.' : 'Kaydedilemedi: tarayıcı depolamaya izin vermiyor.')}
          className="rounded-full bg-ink-900 px-4 py-2.5 text-[13px] font-semibold text-text-on-ink transition-colors hover:bg-ink-800 disabled:opacity-40"
        >
          Kaydet
        </button>
        <button
          type="button"
          onClick={() => {
            setDraft(EMPTY_LETTERHEAD);
            setStatus(saveLetterhead(EMPTY_LETTERHEAD) ? 'Antet bu tarayıcıdan silindi.' : null);
          }}
          className="rounded-full border border-black/15 px-4 py-2.5 text-[13px] text-text-on-paper-muted transition-colors hover:border-black/30 hover:text-text-on-paper"
        >
          Temizle
        </button>
        {status && (
          <p role="status" className="text-[12.5px] text-text-on-paper-muted">
            {status}
          </p>
        )}
      </div>
    </section>
  );
}

function ClientEmailSettings() {
  const panel = usePanel();
  const delivers = panel.allows('delivery');
  const { cadence, weekday, hour, brandColor } = panel.delivery;
  const hh = `${String(hour).padStart(2, '0')}:00`;

  return (
    <section id="muvekkil-epostalari" className="scroll-mt-24 rounded-card border border-black/8 bg-paper-50 p-6">
      <div className="flex flex-wrap items-center gap-2.5">
        <h2 className="display text-[18px] text-text-on-paper">Müvekkil e-postaları</h2>
        {!delivers && (
          <span className="cite rounded-full border border-black/15 px-2 py-0.5 text-[10.5px] text-text-on-paper-muted">Kapalı</span>
        )}
      </div>

      {!delivers ? (
        <p className="mt-3 rounded-xl bg-black/[0.03] px-4 py-3 text-[13px] leading-[1.6] text-text-on-paper-muted">
          Müvekkile gönderim şu an paketinizde kapalı. Onayladığınız yazıları web sitenize aktarabilir, haftalık
          derleme hazırlayabilirsiniz.
        </p>
      ) : (
        <>
          <p className="mt-1.5 max-w-[60ch] text-[13.5px] leading-[1.65] text-text-on-paper-muted">
            {cadence === 'weekly'
              ? `Haftada bir: ${WEEKDAYS[weekday - 1]}, saat ${hh}. O hafta onayladıklarınızla tek e-posta; acil olanlar onaylanınca hemen gider.`
              : `Her gün, saat ${hh}: o gün onayladıklarınızla tek e-posta. Acil olanlar onaylanınca hemen gider.`}
          </p>

          <div className="mt-5 flex flex-wrap items-end gap-4">
            <div role="radiogroup" aria-label="Sıklık" className="flex gap-1 rounded-xl border border-black/8 bg-paper-100 p-1">
              {(['daily', 'weekly'] as const).map((c) => (
                <button
                  key={c}
                  type="button"
                  role="radio"
                  aria-checked={cadence === c}
                  onClick={() => panel.setDelivery({ cadence: c })}
                  className={`rounded-lg px-3.5 py-2 text-[13px] ${cadence === c ? 'bg-ink-900 text-text-on-ink' : 'text-text-on-paper-muted hover:text-text-on-paper'}`}
                >
                  {c === 'daily' ? 'Her gün' : 'Haftada bir'}
                </button>
              ))}
            </div>
            {cadence === 'weekly' && (
              <label className="block">
                <span className="text-[12.5px] text-text-on-paper-muted">Gün</span>
                <select
                  value={weekday}
                  onChange={(e) => panel.setDelivery({ weekday: Number(e.target.value) })}
                  className="mt-1 block rounded-xl border border-black/10 bg-white px-3 py-2 text-[13.5px] text-text-on-paper"
                >
                  {WEEKDAYS.map((d, i) => (
                    <option key={d} value={i + 1}>
                      {d}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="block">
              <span className="text-[12.5px] text-text-on-paper-muted">Saat</span>
              <select
                value={hour}
                onChange={(e) => panel.setDelivery({ hour: Number(e.target.value) })}
                className="mt-1 block rounded-xl border border-black/10 bg-white px-3 py-2 text-[13.5px] text-text-on-paper"
              >
                {Array.from({ length: 17 }, (_, i) => i + 6).map((h) => (
                  <option key={h} value={h}>
                    {String(h).padStart(2, '0')}:00
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="mt-6">
            <p className="text-[12.5px] text-text-on-paper-muted">Marka rengi · e-postanın üst çizgisi ve bağlantıları</p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              {SWATCHES.map((c) => (
                <button
                  key={c}
                  type="button"
                  aria-label={`Renk ${c}`}
                  aria-pressed={brandColor === c}
                  onClick={() => panel.setDelivery({ brandColor: c })}
                  className={`h-8 w-8 rounded-full border-2 border-white ${brandColor === c ? 'ring-2 ring-ink-900 ring-offset-1' : 'shadow-[0_0_0_1px_rgba(0,0,0,0.12)]'}`}
                  style={{ backgroundColor: c }}
                />
              ))}
              <label className="flex items-center gap-2 text-[12.5px] text-text-on-paper-muted">
                <input
                  type="color"
                  value={brandColor ?? '#1a1a1a'}
                  onChange={(e) => panel.setDelivery({ brandColor: e.target.value.toLowerCase() })}
                  className="h-8 w-10 cursor-pointer rounded border border-black/10 bg-white"
                />
                Özel
              </label>
              {brandColor && (
                <button type="button" onClick={() => panel.setDelivery({ brandColor: null })} className="text-[12.5px] text-text-on-paper-muted underline underline-offset-4">
                  Renk yok
                </button>
              )}
            </div>

            {/* What the client sees at the top of the letter. */}
            <div className="mt-4 max-w-[460px] rounded-xl border border-black/8 bg-white p-4 text-[13px] leading-[1.6] text-text-on-paper">
              <div className="pt-3" style={{ borderTop: `3px solid ${brandColor ?? 'transparent'}` }}>
                <p>Merhaba,</p>
                <p className="mt-1 text-text-on-paper-muted">
                  {cadence === 'weekly' ? 'Bu hafta sizi' : 'Sizi'} ilgilendirdiğini düşündüğümüz mevzuat değişikliklerini bilginize sunarız…
                </p>
                <p className="mt-2 text-[12px]" style={{ color: brandColor ?? '#1f4e79' }}>
                  Resmî metni görüntüle
                </p>
              </div>
            </div>
            <p className="mt-2 text-[12px] text-text-on-paper-muted">
              E-posta büronuzun kendi posta kutusundan gider; gönderen adresi Ayarlar’da bağladığınız
              adrestir.
            </p>
          </div>
        </>
      )}
    </section>
  );
}
