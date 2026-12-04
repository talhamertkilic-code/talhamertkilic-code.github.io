'use client';

import Link from 'next/link';
import { DELIVERY_LINE_TR, FEATURE_COPY, upgradeTarget, type GatedFeature } from '@/lib/plan';
import { formatTry } from '@/lib/product';
import { usePanel } from './PanelContext';

/**
 * A whole screen the package does not open, reached by its address.
 *
 * The rail explains the lock in a dialog; this is for the lawyer who arrives by
 * a bookmark or a link a colleague sent. Same explanation, laid out as a page,
 * and a way to the package page rather than a 404 or a silent redirect.
 */
export function LockedFeature({ feature, preview }: { feature: GatedFeature; preview?: React.ReactNode }) {
  const panel = usePanel();
  const copy = FEATURE_COPY[feature];
  const target = upgradeTarget(panel.plan, feature);
  const delivery = feature === 'clients' || feature === 'delivery' || feature === 'mailbox' || feature === 'dsr';

  return (
    <div className="mx-auto max-w-[860px]">
      <section className="overflow-hidden rounded-card border border-black/8 bg-paper-50">
        <div aria-hidden className="seal-gradient h-[3px]" />
        <div className="grid grid-cols-1 gap-8 p-7 sm:p-9 md:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
          <div>
            <p className="eyebrow flex items-center gap-2 text-seal-600">
              <svg width="11" height="12" viewBox="0 0 9 10" fill="none" aria-hidden>
                <rect x="1" y="4.2" width="7" height="5" rx="1" stroke="currentColor" strokeWidth="1.1" />
                <path d="M2.6 4.2V3a1.9 1.9 0 0 1 3.8 0v1.2" stroke="currentColor" strokeWidth="1.1" />
              </svg>
              {target ? `${target.nameTr} paketinde` : 'Paketinizde kapalı'}
            </p>
            <h2 className="display mt-3 text-[28px] leading-[1.15] text-text-on-paper">{copy.titleTr}</h2>
            <p className="mt-3 text-[14.5px] leading-[1.7] text-text-on-paper-muted">{copy.whatTr}</p>
            {delivery && (
              <p className="mt-4 border-l-2 border-seal-500/40 pl-3.5 text-[13px] leading-[1.7] text-text-on-paper-muted">
                {DELIVERY_LINE_TR}
              </p>
            )}

            <div className="mt-7 flex flex-wrap gap-2.5">
              {target && (
                <Link
                  href={`/panel/paket?paket=${target.key}&ozellik=${feature}`}
                  className="seal-gradient glass-sweep rounded-full px-5 py-3 text-[14px] font-semibold text-white transition-transform duration-300 hover:-translate-y-0.5"
                >
                  <span className="relative z-10">{target.nameTr} paketine geç</span>
                </Link>
              )}
              <Link
                href="/panel"
                className="rounded-full border border-black/12 px-5 py-3 text-[14px] text-text-on-paper transition-colors hover:border-black/25 hover:bg-black/[0.03]"
              >
                Yayımlananlara dön
              </Link>
            </div>
          </div>

          {target && (
            <div className="rounded-2xl border border-black/8 bg-white p-5">
              <p className="display text-[20px] text-text-on-paper">{target.nameTr}</p>
              <p className="cite mt-1 text-text-on-paper-muted">
                {target.monthlyMinor === null ? 'teklif usulü' : `${formatTry(target.monthlyMinor)} ₺ / ay · KDV dahil`}
              </p>
              <ul className="mt-4 space-y-2">
                {target.featuresTr.slice(1).map((line) => (
                  <li key={line} className="flex items-start gap-2.5 text-[13px] leading-[1.55] text-text-on-paper-muted">
                    <svg className="mt-[5px] shrink-0 text-seal-500" width="11" height="11" viewBox="0 0 11 11" fill="none" aria-hidden>
                      <path d="M1.8 5.6 4.2 8 9.2 2.8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                    <span>{line}</span>
                  </li>
                ))}
              </ul>
              {panel.trialDaysLeft > 0 && (
                <p className="mt-4 text-[12px] leading-[1.6] text-text-on-paper-muted">
                  Deneme süreniz boyunca paket değiştirmek ücret doğurmaz.
                </p>
              )}
            </div>
          )}
        </div>
      </section>

      {preview && (
        <div className="relative mt-6">
          {/* What the screen looks like once it is open, dimmed and inert, so the
              upgrade is a thing a lawyer can picture rather than a promise. */}
          <div aria-hidden inert className="pointer-events-none select-none opacity-45 blur-[1.5px]">
            {preview}
          </div>
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-40 bg-gradient-to-t from-paper-100 to-transparent" />
        </div>
      )}
    </div>
  );
}
