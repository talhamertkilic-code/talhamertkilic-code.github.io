'use client';

import { Dialog, DialogButton } from '@/components/ui/Dialog';
import { DELIVERY_LINE_TR, FEATURE_COPY, upgradeTarget, type GatedFeature } from '@/lib/plan';
import { CONTACT, formatTry, type Plan } from '@/lib/product';

/**
 * What a firm sees when it reaches for something its package does not open.
 *
 * Three things, in this order: what the feature does, which package opens it
 * and what that costs, and - for the client-delivery features - why the line is
 * drawn there at all. Never a bare "upgrade required": a lawyer who does not
 * know why a button is locked assumes the product is broken.
 *
 * Nothing here changes the package. The dialog leads to the package page,
 * where the change is made deliberately and, for Büro, together with the
 * data-processing agreement.
 */
export function UpgradeDialog({
  feature,
  plan,
  trialDaysLeft,
  onClose,
}: {
  feature: GatedFeature;
  plan: Plan;
  trialDaysLeft: number;
  onClose: () => void;
}) {
  const copy = FEATURE_COPY[feature];
  const target = upgradeTarget(plan, feature);
  const delivery = feature === 'clients' || feature === 'delivery' || feature === 'mailbox' || feature === 'dsr';
  const contactOnly = !target || target.monthlyMinor === null;
  const mailto = `mailto:${CONTACT.email}?subject=${encodeURIComponent(`${target?.nameTr ?? 'Partner'} paketi görüşme talebi`)}`;

  const limitLine =
    feature === 'seats'
      ? `${plan.nameTr} paketinde ${plan.seats ?? 'sınırsız'} kullanıcı koltuğu var ve hepsi dolu. Bekleyen bir daveti iptal ederek de yer açabilirsiniz.`
      : feature === 'client_limit'
        ? `${plan.nameTr} paketinde en fazla ${plan.clientLimit ?? 'sınırsız'} müvekkil kaydı tutulabilir ve sınıra ulaştınız. Abonelikten ayrılmış kayıtlar sınırdan düşmez.`
        : null;

  return (
    <Dialog
      open
      onClose={onClose}
      size="md"
      eyebrow={target ? `${target.nameTr} paketinde` : 'Paket sınırı'}
      title={
        target ? (
          <>
            {copy.titleTr} <span className="seal-text">{target.nameTr}</span> paketinde
          </>
        ) : (
          copy.titleTr
        )
      }
      description={limitLine ?? copy.whatTr}
      footer={
        <>
          <DialogButton variant="quiet" onClick={onClose}>
            Şimdilik değil
          </DialogButton>
          {contactOnly ? (
            <DialogButton variant="primary" href={mailto}>
              Görüşme talep et
            </DialogButton>
          ) : (
            <DialogButton variant="primary" href={`/panel/paket?paket=${target.key}&ozellik=${feature}`}>
              {target.nameTr} paketine geç
            </DialogButton>
          )}
        </>
      }
    >
      {limitLine && <p className="-mt-2 mb-4 text-[14px] leading-[1.7] text-text-on-paper-muted">{copy.whatTr}</p>}

      {target && (
        <div className="rounded-2xl border border-black/10 bg-white p-5">
          <div className="flex flex-wrap items-baseline justify-between gap-3">
            <p className="display text-[20px] text-text-on-paper">{target.nameTr}</p>
            <p className="cite text-text-on-paper-muted">
              {target.monthlyMinor === null
                ? 'teklif usulü'
                : `${formatTry(target.monthlyMinor)} ₺ / ay · KDV dahil`}
            </p>
          </div>
          <ul className="mt-3.5 space-y-2">
            {target.featuresTr.slice(1, 5).map((line) => (
              <li key={line} className="flex items-start gap-2.5 text-[13.5px] leading-[1.55] text-text-on-paper-muted">
                <svg className="mt-[5px] shrink-0 text-seal-500" width="11" height="11" viewBox="0 0 11 11" fill="none" aria-hidden>
                  <path d="M1.8 5.6 4.2 8 9.2 2.8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                <span>{line}</span>
              </li>
            ))}
          </ul>

          {trialDaysLeft > 0 && !contactOnly && (
            <p className="mt-4 rounded-xl bg-seal-500/[0.06] px-3.5 py-2.5 text-[12.5px] leading-[1.6] text-text-on-paper">
              Denemeniz sürüyor ({trialDaysLeft} gün). {target.nameTr} paketine geçmek ücret doğurmaz;
              deneme bitiminde hangi paketle devam edeceğinizi siz seçersiniz.
            </p>
          )}
        </div>
      )}

      {!target && (
        <p className="text-[13.5px] leading-[1.7] text-text-on-paper-muted">
          En üst paketin sınırı, büronuzla birlikte belirlenir. Bize yazın; ihtiyacınıza göre
          genişletelim.
        </p>
      )}

      {delivery && (
        <p className="mt-4 border-l-2 border-seal-500/40 pl-3.5 text-[12.5px] leading-[1.7] text-text-on-paper-muted">
          {DELIVERY_LINE_TR}
        </p>
      )}
    </Dialog>
  );
}
