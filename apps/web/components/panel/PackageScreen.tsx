'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { Dialog, DialogButton } from '@/components/ui/Dialog';
import { CLIENTS, MEMBERS } from '@/lib/panel-data';
import { FEATURE_COPY, type GatedFeature, type PlanKey } from '@/lib/plan';
import { CONTACT, PLANS, TRIAL, formatTry, yearlyMonthlyMinor, type Plan } from '@/lib/product';
import { usePanel } from './PanelContext';

/**
 * The package, and changing it.
 *
 * Moving up to Büro is the one change with a condition: it makes the firm a
 * data controller over its clients' personal data, so it goes through the
 * data-processing agreement first. That is the permission step, placed where
 * the obligation begins - not at signup, where it would be one more box.
 *
 * Payment is not live. The plans table carries `pricing_mode = 'unpriced'`
 * and no payment provider is connected, so this page says that where a card
 * form would be, rather than drawing a form that goes nowhere. During the
 * trial nothing is charged either way.
 */

const ORDER: PlanKey[] = ['solo', 'buro', 'partner'];

export function PackageScreen() {
  const panel = usePanel();
  const params = useSearchParams();
  const wanted = params.get('paket') as PlanKey | null;
  const feature = params.get('ozellik') as GatedFeature | null;
  const [cycle, setCycle] = useState<'monthly' | 'yearly'>('monthly');
  const [changed, setChanged] = useState<Plan | null>(null);
  const [downgrade, setDowngrade] = useState<Plan | null>(null);
  const [cancelOpen, setCancelOpen] = useState(false);

  const current = panel.plan;
  const seatsUsed = current.seats === null ? MEMBERS.length : Math.min(MEMBERS.length, current.seats);
  const clientsUsed = current.clientDelivery ? CLIENTS.length : 0;

  function moveTo(plan: Plan) {
    const up = ORDER.indexOf(plan.key) > ORDER.indexOf(current.key);
    if (!up) {
      setDowngrade(plan);
      return;
    }
    const finish = () => {
      panel.upgradeTo(plan.key);
      setChanged(plan);
    };
    // Becoming a data controller over clients' data needs the agreement first.
    if (plan.clientDelivery && !current.clientDelivery) panel.requireDpa(finish);
    else finish();
  }

  return (
    <div className="mx-auto max-w-[1080px] space-y-6">
      {changed && (
        <div role="status" className="rounded-card border border-verdict-500/30 bg-verdict-500/[0.06] px-5 py-4 text-[13.5px] leading-[1.6] text-text-on-paper">
          <span className="font-semibold">{changed.nameTr} paketine geçtiniz.</span>{' '}
          {changed.clientDelivery ? (
            <>
              Sıradaki adım: müvekkile gönderim için{' '}
              <button type="button" onClick={panel.openMailbox} className="font-semibold text-seal-600 underline underline-offset-4">
                posta kutunuzu bağlayın
              </button>{' '}
              ve{' '}
              <Link href="/panel/muvekkiller" className="font-semibold text-seal-600 underline underline-offset-4">
                müvekkillerinizi ekleyin
              </Link>
              .
            </>
          ) : null}
          {panel.trialDaysLeft > 0 && ' Deneme süreniz aynen devam ediyor; ücret alınmadı.'}
        </div>
      )}

      {feature && wanted && wanted !== current.key && !changed && (
        <p className="rounded-card border border-seal-500/25 bg-seal-500/[0.05] px-5 py-3.5 text-[13.5px] text-text-on-paper">
          <span className="font-semibold">{FEATURE_COPY[feature]?.titleTr ?? 'Bu özellik'}</span>{' '}
          {PLANS.find((p) => p.key === wanted)?.nameTr ?? ''} paketinde. Aşağıdan geçebilirsiniz.
        </p>
      )}

      {/* ----------------------------- current ------------------------------ */}
      <section className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <div className="rounded-card border border-black/8 bg-paper-50 p-5 md:col-span-1">
          <p className="eyebrow text-text-on-paper-muted">Paketiniz</p>
          <p className="display mt-2 text-[30px] leading-none text-text-on-paper">{current.nameTr}</p>
          <p className="cite mt-2 text-text-on-paper-muted">
            {panel.trialDaysLeft > 0 ? `deneme · ${panel.trialDaysLeft} gün kaldı` : 'etkin'}
          </p>
          {panel.trialDaysLeft > 0 && (
            <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-black/[0.07]" aria-hidden>
              <div
                className="seal-gradient h-full rounded-full"
                style={{ width: `${((TRIAL.days - panel.trialDaysLeft) / TRIAL.days) * 100}%` }}
              />
            </div>
          )}
        </div>
        {/* Solo is the lawyer alone; a seat count there would only say "1 / 1". */}
        {current.seats !== 1 && <Usage label="Kullanıcı koltuğu" used={seatsUsed} limit={current.seats} />}
        <Usage label="Müvekkil" used={clientsUsed} limit={current.clientLimit} off={!current.clientDelivery} />
      </section>

      {panel.trialDaysLeft > 0 && (
        <p className="rounded-card border border-black/8 bg-paper-50 px-5 py-4 text-[13.5px] leading-[1.7] text-text-on-paper-muted">
          Denemeye başlarken kart bilgisi almadık, bu yüzden süre dolduğunda{' '}
          <span className="text-text-on-paper">otomatik ücret alınmaz</span>; hesabınız durur. Deneme
          süresince paketler arasında ücretsiz geçebilirsiniz. Deneme her e-posta adresi için bir kezdir.
        </p>
      )}

      {/* ------------------------------ plans ------------------------------- */}
      <section>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="display text-[20px] text-text-on-paper">Paketler</h2>
          <div className="inline-flex rounded-full border border-black/10 bg-paper-50 p-1" role="radiogroup" aria-label="Faturalandırma dönemi">
            {(['monthly', 'yearly'] as const).map((key) => (
              <button
                key={key}
                type="button"
                role="radio"
                aria-checked={cycle === key}
                onClick={() => setCycle(key)}
                className={`rounded-full px-4 py-1.5 text-[13px] transition-colors ${
                  cycle === key ? 'bg-ink-900 text-text-on-ink' : 'text-text-on-paper-muted hover:text-text-on-paper'
                }`}
              >
                {key === 'monthly' ? 'Aylık' : 'Yıllık · 2 ay bedava'}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          {PLANS.map((plan) => {
            const isCurrent = plan.key === current.key;
            const highlighted = wanted === plan.key && !isCurrent;
            const price = cycle === 'yearly' ? yearlyMonthlyMinor(plan) : plan.monthlyMinor;
            return (
              <article
                key={plan.key}
                className={`flex flex-col rounded-card border bg-paper-50 p-6 transition-shadow ${
                  highlighted
                    ? 'border-seal-500/50 shadow-[0_18px_50px_-30px_rgba(246,27,49,0.6)]'
                    : isCurrent
                      ? 'border-ink-900/40'
                      : 'border-black/8'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <h3 className="display text-[21px] text-text-on-paper">{plan.nameTr}</h3>
                  {isCurrent && <span className="cite rounded-full bg-ink-900 px-2.5 py-1 text-text-on-ink">mevcut</span>}
                </div>
                <p className="mt-1 text-[13px] text-text-on-paper-muted">{plan.taglineTr}</p>
                <p className="mt-4 text-text-on-paper">
                  {price === null ? (
                    <span className="display text-[26px]">Teklif usulü</span>
                  ) : (
                    <>
                      <span className="display text-[32px]">{formatTry(price)}</span>
                      <span className="text-[14px] text-text-on-paper-muted"> ₺ / ay</span>
                    </>
                  )}
                </p>
                <p className="cite mt-1 text-text-on-paper-muted">
                  {price === null
                    ? 'büronuzun ölçeğine göre'
                    : cycle === 'yearly'
                      ? `yıllık ${formatTry(plan.yearlyTotalMinor ?? 0)} ₺, KDV hariç`
                      : 'aylık, KDV hariç'}
                </p>

                <ul className="mt-5 flex-1 space-y-2">
                  {plan.featuresTr.map((line) => (
                    <li key={line} className="flex items-start gap-2.5 text-[13px] leading-[1.55] text-text-on-paper-muted">
                      <svg className="mt-[5px] shrink-0 text-seal-500" width="10" height="10" viewBox="0 0 11 11" fill="none" aria-hidden>
                        <path d="M1.8 5.6 4.2 8 9.2 2.8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                      <span>{line}</span>
                    </li>
                  ))}
                </ul>

                <div className="mt-6">
                  {isCurrent ? (
                    <p className="rounded-full border border-black/10 px-4 py-2.5 text-center text-[13.5px] text-text-on-paper-muted">
                      Şu an bu paketi kullanıyorsunuz
                    </p>
                  ) : plan.monthlyMinor === null ? (
                    <a
                      href={`mailto:${CONTACT.email}?subject=${encodeURIComponent('Partner paketi görüşme talebi')}`}
                      className="block rounded-full border border-black/15 px-4 py-2.5 text-center text-[13.5px] font-semibold text-text-on-paper transition-colors hover:border-black/30 hover:bg-black/[0.03]"
                    >
                      Görüşme talep et
                    </a>
                  ) : (
                    <button
                      type="button"
                      onClick={() => moveTo(plan)}
                      className={`w-full rounded-full px-4 py-2.5 text-[13.5px] font-semibold transition-all ${
                        ORDER.indexOf(plan.key) > ORDER.indexOf(current.key)
                          ? 'seal-gradient glass-sweep text-white hover:-translate-y-0.5'
                          : 'border border-black/15 text-text-on-paper hover:border-black/30 hover:bg-black/[0.03]'
                      }`}
                    >
                      <span className="relative z-10">{plan.nameTr} paketine geç</span>
                    </button>
                  )}
                  {!isCurrent && plan.clientDelivery && !current.clientDelivery && plan.monthlyMinor !== null && (
                    <p className="mt-2 text-center text-[11.5px] leading-[1.5] text-text-on-paper-muted">
                      Geçişte Veri İşleyen Sözleşmesi’ni onaylamanız istenir.
                    </p>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      </section>

      {/* ------------------------------ billing ----------------------------- */}
      <section className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <div className="rounded-card border border-black/8 bg-paper-50 p-6">
          <h2 className="display text-[18px] text-text-on-paper">Ödeme yöntemi</h2>
          <p className="mt-2 text-[13.5px] leading-[1.65] text-text-on-paper-muted">
            Kayıtlı ödeme yöntemi yok. Deneme süresince kart istemiyoruz; aboneliğe geçtiğinizde ödeme,
            lisanslı bir ödeme kuruluşu üzerinden alınır ve kart bilgileriniz Mevzudar sunucularında
            saklanmaz.
          </p>
          <button
            type="button"
            disabled
            className="mt-4 rounded-full border border-black/15 px-4 py-2.5 text-[13.5px] text-text-on-paper disabled:cursor-not-allowed disabled:opacity-50"
          >
            Ödeme yöntemi ekle
          </button>
          <p className="cite mt-2 text-text-on-paper-muted">ödeme altyapısı henüz devrede değil</p>
        </div>

        <div className="rounded-card border border-black/8 bg-paper-50 p-6">
          <h2 className="display text-[18px] text-text-on-paper">Faturalar</h2>
          <p className="mt-2 text-[13.5px] leading-[1.65] text-text-on-paper-muted">
            Fatura ve ödeme bilgileriniz Mevzudar’da tutulmaz. Ödeme ve faturalandırma, ödeme kuruluşunun
            kendi sayfasında yapılır; faturanız e-posta adresinize gelir.
          </p>
        </div>
      </section>

      <section className="flex flex-wrap items-center justify-between gap-4 rounded-card border border-black/8 bg-paper-50 p-6">
        <div className="min-w-0 flex-1 basis-[320px]">
          <h2 className="display text-[18px] text-text-on-paper">Aboneliği sonlandırmak</h2>
          <p className="mt-1.5 text-[13.5px] leading-[1.65] text-text-on-paper-muted">
            Taahhüt yok. Koşullar:{' '}
            <Link href="/yasal/iptal-iade" className="text-text-on-paper underline underline-offset-4">
              İptal ve İade
            </Link>{' '}
            ·{' '}
            <Link href="/yasal/mesafeli-hizmet-sozlesmesi" className="text-text-on-paper underline underline-offset-4">
              Mesafeli Hizmet Sözleşmesi
            </Link>
          </p>
        </div>
        <button
          type="button"
          onClick={() => setCancelOpen(true)}
          className="shrink-0 rounded-full border border-black/15 px-4 py-2.5 text-[13.5px] text-text-on-paper-muted transition-colors hover:border-seal-500/40 hover:text-seal-600"
        >
          Aboneliği iptal et
        </button>
      </section>

      {downgrade && (
        <Dialog
          open
          onClose={() => setDowngrade(null)}
          size="md"
          eyebrow="Paket değişikliği"
          title={`${downgrade.nameTr} paketine geçmek üzeresiniz`}
          description={
            downgrade.clientDelivery
              ? 'Koltuk ve müvekkil sınırları düşer. Sınırın üzerindeki davetleri ve kayıtları geçişten önce azaltmanız gerekir.'
              : 'Solo’da müvekkile gönderim yoktur. Geçtiğiniz anda:'
          }
          footer={
            <>
              <DialogButton variant="quiet" onClick={() => setDowngrade(null)}>
                Vazgeç
              </DialogButton>
              <DialogButton
                onClick={() => {
                  panel.setPreviewPlan(downgrade.key);
                  setChanged(downgrade);
                  setDowngrade(null);
                }}
              >
                {downgrade.nameTr} paketine geç
              </DialogButton>
            </>
          }
        >
          {!downgrade.clientDelivery && (
            <ul className="space-y-2 text-[13.5px] leading-[1.6] text-text-on-paper-muted">
              <li>• Bekleyen müvekkil gönderimleri durur; onaylanmış ama çıkmamış iletiler gönderilmez.</li>
              <li>• Müvekkil listeniz silinmez, dondurulur: 180 gün içinde Büro’ya dönerseniz olduğu gibi geri gelir, sonra silinir.</li>
              <li>• Bağlı posta kutunuzdan hiçbir ileti çıkmaz; bağlantıyı Ayarlar’dan kaldırabilirsiniz.</li>
              <li>• Solo tek kullanıcılıdır: yalnızca siz kalırsınız; önce diğer üyeleri çıkarın.</li>
            </ul>
          )}
        </Dialog>
      )}

      {cancelOpen && (
        <Dialog
          open
          onClose={() => setCancelOpen(false)}
          size="sm"
          eyebrow="İptal"
          title={panel.trialDaysLeft > 0 ? 'Deneme süresinde iptal edecek bir şey yok' : 'Aboneliği iptal et'}
          description={
            panel.trialDaysLeft > 0
              ? 'Kart bilgisi almadığımız için bir ödeme de başlamadı: deneme süresi dolduğunda hesabınız kendiliğinden durur. Hesabınızı ve verilerinizi hemen kapatmak isterseniz Hesabım sayfasından yapabilirsiniz.'
              : 'İptal, içinde bulunduğunuz dönemin sonunda geçerli olur; o güne kadar kullanmaya devam edersiniz. Kısmi iade yapılmaz; ayrıntı İptal ve İade Koşulları’nda.'
          }
          footer={
            panel.trialDaysLeft > 0 ? (
              <>
                <DialogButton variant="quiet" onClick={() => setCancelOpen(false)}>
                  Kapat
                </DialogButton>
                <DialogButton href="/panel/hesap#hesap-kapat">Hesabım’a git</DialogButton>
              </>
            ) : (
              <>
                <DialogButton variant="quiet" onClick={() => setCancelOpen(false)}>
                  Vazgeç
                </DialogButton>
                <DialogButton onClick={() => setCancelOpen(false)}>Dönem sonunda iptal et</DialogButton>
              </>
            )
          }
        />
      )}
    </div>
  );
}

function Usage({ label, used, limit, off }: { label: string; used: number; limit: number | null; off?: boolean }) {
  const percent = limit === null ? 10 : limit === 0 ? 0 : Math.min(100, (used / limit) * 100);
  return (
    <div className="rounded-card border border-black/8 bg-paper-50 p-5">
      <p className="eyebrow text-text-on-paper-muted">{label}</p>
      {off ? (
        <>
          <p className="display mt-2 text-[26px] leading-none text-text-on-paper-muted">—</p>
          <p className="cite mt-2 text-text-on-paper-muted">bu pakette yok</p>
        </>
      ) : (
        <>
          <p className="display mt-2 text-[26px] leading-none text-text-on-paper">
            {used}
            <span className="text-[16px] text-text-on-paper-muted"> / {limit ?? 'sınırsız'}</span>
          </p>
          <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-black/[0.07]" aria-hidden>
            <div className="seal-gradient h-full rounded-full" style={{ width: `${percent}%` }} />
          </div>
        </>
      )}
    </div>
  );
}
