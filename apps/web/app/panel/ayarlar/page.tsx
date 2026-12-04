import { Shell } from '@/components/panel/Shell';
import { ORG } from '@/lib/panel-data';
import { PLANS, TRIAL, formatTry } from '@/lib/product';

export const metadata = { title: 'Ayarlar' };

/**
 * Settings, in the order a firm actually needs them.
 *
 * The mailbox comes first because until it is connected, approving a draft
 * queues an email that cannot leave. The subscription comes second because a
 * firm on day three of a five-day trial wants to know what happens on day six
 * without hunting for it.
 */
export default function SettingsPage() {
  const plan = PLANS.find((p) => p.nameTr === ORG.planTr);

  return (
    <Shell title="Ayarlar" lede={ORG.nameTr}>
      <div className="mx-auto max-w-[860px] space-y-5">
        {/* ------------------------------ mailbox ----------------------------- */}
        <section className="rounded-card border border-black/8 bg-paper-50 p-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0">
              <h2 className="display text-[18px] text-text-on-paper">Gönderim posta kutusu</h2>
              <p className="mt-1.5 max-w-[52ch] text-[13.5px] leading-[1.65] text-text-on-paper-muted">
                Müvekkil e-postaları büronuzun kendi adresinden çıkar. Yalnızca{' '}
                <span className="cite">gmail.send</span> izni isteriz — posta kutunuzu okuma ya da
                taslak oluşturma izni istemeyiz.
              </p>
            </div>
            <button
              type="button"
              className="shrink-0 rounded-full border border-black/15 px-4 py-2.5 text-[13.5px] text-text-on-paper transition-colors duration-200 hover:border-black/30 hover:bg-black/[0.03]"
            >
              Gmail hesabı bağla
            </button>
          </div>

          <div className="mt-5 flex items-center gap-3 rounded-xl border border-brass-400/30 bg-brass-400/[0.07] px-4 py-3">
            <span aria-hidden className="text-[15px]">⚠</span>
            <p className="text-[13px] leading-[1.6] text-text-on-paper">
              Henüz bağlı bir hesap yok. Onayladığınız taslaklar kuyrukta bekler, gönderilmez.
            </p>
          </div>
        </section>

        {/* --------------------------- subscription --------------------------- */}
        <section className="rounded-card border border-black/8 bg-paper-50 p-6">
          <h2 className="display text-[18px] text-text-on-paper">Abonelik</h2>

          <div className="mt-4 flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="text-[13px] text-text-on-paper-muted">Paket</p>
              <p className="display mt-1 text-[26px] leading-none text-text-on-paper">
                {ORG.planTr}
              </p>
            </div>
            {plan?.monthlyMinor != null && (
              <p className="cite text-text-on-paper-muted">
                bitişte aylık {formatTry(plan.monthlyMinor)} ₺
              </p>
            )}
          </div>

          {ORG.trialDaysLeft > 0 && (
            <div className="mt-5 rounded-xl border border-seal-500/25 bg-seal-500/[0.05] p-4">
              <div className="flex items-center justify-between gap-3">
                <p className="text-[13.5px] font-semibold text-text-on-paper">
                  Deneme sürüyor · {ORG.trialDaysLeft} gün kaldı
                </p>
                <span className="cite text-text-on-paper-muted">
                  {TRIAL.days} günün {TRIAL.days - ORG.trialDaysLeft}’i kullanıldı
                </span>
              </div>
              <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-black/[0.07]">
                <div
                  className="seal-gradient h-full rounded-full"
                  style={{ width: `${((TRIAL.days - ORG.trialDaysLeft) / TRIAL.days) * 100}%` }}
                />
              </div>
              <p className="mt-3 text-[12.5px] leading-[1.65] text-text-on-paper-muted">
                Kart bilgisi almadık, dolayısıyla süre dolduğunda otomatik ücret alınmaz.
                Hesabınız durur; devam etmek isterseniz ödeme bilgilerinizi o zaman isteriz.
              </p>
              <button
                type="button"
                className="seal-gradient glass-sweep mt-4 rounded-full px-4 py-2.5 text-[13.5px] font-semibold text-white transition-transform duration-300 hover:-translate-y-0.5"
              >
                <span className="relative z-10">Aboneliğe geç</span>
              </button>
            </div>
          )}
        </section>

        {/* ------------------------------- legal ------------------------------ */}
        <section className="rounded-card border border-black/8 bg-paper-50 p-6">
          <h2 className="display text-[18px] text-text-on-paper">Sözleşmeler ve KVKK</h2>
          <ul className="mt-4 divide-y divide-black/6">
            {[
              {
                title: 'Veri İşleyen Sözleşmesi (DPA)',
                note: 'Müvekkil kaydı açabilmek için imzalanmış olmalı — imzasız hesapta müvekkil kaydı oluşturulamaz.',
                state: 'İmzalanmadı',
                urgent: true,
              },
              {
                title: 'Aydınlatma metni',
                note: 'Müvekkillerinize gönderilen iletilerde bağlantı olarak yer alır.',
                state: 'Hazırlanıyor',
                urgent: false,
              },
              {
                title: 'Veri sahibi başvuruları',
                note: 'Dışa aktarma ve silme talepleri; yasal süre otuz gün.',
                state: 'Bekleyen yok',
                urgent: false,
              },
            ].map((row) => (
              <li key={row.title} className="flex flex-wrap items-center gap-4 py-3.5 first:pt-0">
                <div className="min-w-0 flex-1">
                  <p className="text-[14px] text-text-on-paper">{row.title}</p>
                  <p className="mt-0.5 text-[12.5px] leading-[1.6] text-text-on-paper-muted">
                    {row.note}
                  </p>
                </div>
                <span
                  className={`cite shrink-0 rounded-full px-2.5 py-1 ${
                    row.urgent
                      ? 'bg-seal-500/10 text-seal-600'
                      : 'bg-black/[0.05] text-text-on-paper-muted'
                  }`}
                >
                  {row.state}
                </span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </Shell>
  );
}
