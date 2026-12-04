'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { usePanel } from './PanelContext';
import { FirmIdentity } from './FirmIdentity';
import { RelevanceRules } from './RelevanceRules';

/**
 * Settings, in the order a firm actually needs them.
 *
 * The mailbox comes first because until it is connected, approving a draft
 * queues an email that cannot leave. The agreements come second because they
 * are what the mailbox and the client list depend on. The package has its own
 * page; this one only says which it is and links there.
 *
 * `?posta=baglandi|hata` is how the Google callback comes back
 * (`/ayarlar/posta?durum=…` on the API redirects here), so the result of the
 * round trip is said on the screen it returns to.
 */

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' });
}

export function SettingsScreen() {
  const panel = usePanel();
  const params = useSearchParams();
  const returned = params.get('posta') ?? params.get('durum');
  const delivers = panel.allows('mailbox');

  return (
    <div className="mx-auto max-w-[860px] space-y-5">
      {returned === 'baglandi' && (
        <p role="status" className="rounded-card border border-verdict-500/30 bg-verdict-500/[0.06] px-5 py-3.5 text-[13.5px] text-text-on-paper">
          Posta kutunuz bağlandı. Onayladığınız iletiler artık büronuzun adresinden çıkacak.
        </p>
      )}
      {returned === 'hata' && (
        <p role="alert" className="rounded-card border border-seal-500/30 bg-seal-500/[0.06] px-5 py-3.5 text-[13.5px] text-text-on-paper">
          Posta kutusu bağlantısı tamamlanamadı. İzin ekranında onay verilmediyse, süre dolduysa ya da
          Microsoft 365 yöneticinizin onayı gerekiyorsa tekrar deneyin; sorun sürerse bize yazın.
        </p>
      )}

      {/* ------------------------------ mailbox ----------------------------- */}
      <section className="rounded-card border border-black/8 bg-paper-50 p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 className="display flex items-center gap-2.5 text-[18px] text-text-on-paper">
              Gönderim posta kutusu
              {!delivers && <PlanChip label="Büro" />}
            </h2>
            <p className="mt-1.5 max-w-[52ch] text-[13.5px] leading-[1.65] text-text-on-paper-muted">
              Müvekkil e-postaları büronuzun kendi adresinden çıkar — Gmail / Google Workspace ya da Outlook /
              Microsoft 365. Yalnızca gönderme izni isteriz (<span className="cite">gmail.send</span> ya da{' '}
              <span className="cite">Mail.Send</span>); posta kutunuzu okuma izni istemeyiz.
            </p>
          </div>
          {delivers ? (
            panel.mailbox ? (
              <button
                type="button"
                onClick={panel.disconnectMailbox}
                className="shrink-0 rounded-full border border-black/15 px-4 py-2.5 text-[13.5px] text-text-on-paper-muted transition-colors duration-200 hover:border-seal-500/40 hover:text-seal-600"
              >
                Bağlantıyı kaldır
              </button>
            ) : (
              <button
                type="button"
                onClick={panel.openMailbox}
                className="shrink-0 rounded-full border border-black/15 px-4 py-2.5 text-[13.5px] text-text-on-paper transition-colors duration-200 hover:border-black/30 hover:bg-black/[0.03]"
              >
                Posta kutusu bağla
              </button>
            )
          ) : (
            <button
              type="button"
              onClick={() => panel.openUpgrade('mailbox')}
              className="shrink-0 rounded-full border border-dashed border-black/20 px-4 py-2.5 text-[13.5px] text-text-on-paper-muted transition-colors duration-200 hover:border-black/35 hover:text-text-on-paper"
            >
              Posta kutusu bağla
            </button>
          )}
        </div>

        {delivers && panel.mailbox && (
          <div className="mt-5 flex items-center gap-3 rounded-xl border border-verdict-500/25 bg-verdict-500/[0.05] px-4 py-3">
            <span aria-hidden className="text-verdict-600">✓</span>
            <p className="text-[13px] leading-[1.6] text-text-on-paper">
              <span className="cite">{panel.mailbox.email}</span> bağlı ·{' '}
              {panel.mailbox.provider === 'microsoft' ? 'Outlook / Microsoft 365' : 'Gmail'} ·{' '}
              {formatDate(panel.mailbox.connectedAt)}
            </p>
          </div>
        )}
        {delivers && !panel.mailbox && (
          <div className="mt-5 flex items-center gap-3 rounded-xl border border-brass-400/30 bg-brass-400/[0.07] px-4 py-3">
            <span aria-hidden className="text-[15px]">⚠</span>
            <p className="text-[13px] leading-[1.6] text-text-on-paper">
              Henüz bağlı bir hesap yok. Onayladığınız taslaklar kuyrukta bekler, gönderilmez.
            </p>
          </div>
        )}
        {!delivers && (
          <p className="mt-5 rounded-xl bg-black/[0.03] px-4 py-3 text-[13px] leading-[1.6] text-text-on-paper-muted">
            Solo paketinde müvekkile gönderim yok, dolayısıyla bağlanacak bir posta kutusu da yok.
            Onayladığınız özetler arşivinizde durur.
          </p>
        )}
      </section>

      {/* ------------------------------- legal ------------------------------ */}
      <section className="rounded-card border border-black/8 bg-paper-50 p-6">
        <h2 className="display text-[18px] text-text-on-paper">Sözleşmeler ve KVKK</h2>
        <ul className="mt-4 divide-y divide-black/6">
          <Row
            title="Veri İşleyen Sözleşmesi"
            note={
              delivers
                ? 'Müvekkil verisi üzerinde büronuz veri sorumlusu, Mevzudar veri işleyendir. Onaylanmadan müvekkil kaydı oluşturulamaz.'
                : 'Yalnızca müvekkile gönderim açıldığında gerekir.'
            }
            state={
              !delivers
                ? { label: 'Büro paketinde', tone: 'muted' }
                : panel.dpaAcceptedAt
                  ? { label: `Onaylandı · ${formatDate(panel.dpaAcceptedAt)}`, tone: 'ok' }
                  : { label: 'Onaylanmadı', tone: 'urgent' }
            }
            action={
              delivers && !panel.dpaAcceptedAt ? (
                <button type="button" onClick={() => panel.requireDpa()} className="text-[12.5px] font-semibold text-seal-600 underline underline-offset-4">
                  İncele ve onayla
                </button>
              ) : (
                <Link href="/yasal/veri-isleme-sozlesmesi" target="_blank" className="text-[12.5px] text-text-on-paper-muted underline underline-offset-4 hover:text-text-on-paper">
                  Metni görüntüle
                </Link>
              )
            }
          />
          <Row
            title="Müvekkil aydınlatma metni"
            note="Müvekkillerinize vereceğiniz KVKK aydınlatması için doldurulabilir şablon. Her iletinin altında bağlantı olarak yer alır."
            state={{ label: delivers ? 'Şablon hazır' : 'Büro paketinde', tone: 'muted' }}
            action={
              <Link href="/yasal/muvekkil-aydinlatma-sablonu" target="_blank" className="text-[12.5px] text-text-on-paper-muted underline underline-offset-4 hover:text-text-on-paper">
                Şablonu aç
              </Link>
            }
          />
          <Row
            title="Veri sahibi başvuruları"
            note="Müvekkillerinizden gelen dışa aktarma ve silme talepleri; yasal süre otuz gün."
            state={delivers ? { label: 'Bekleyen yok', tone: 'muted' } : { label: 'Büro paketinde', tone: 'muted' }}
            action={
              delivers ? null : (
                <button type="button" onClick={() => panel.openUpgrade('dsr')} className="text-[12.5px] text-text-on-paper-muted underline underline-offset-4 hover:text-text-on-paper">
                  Neden?
                </button>
              )
            }
          />
        </ul>
      </section>

      {/* ------------------------- firm identity, emails ---------------------- */}
      <FirmIdentity />

      {/* ---------------------------- priority rules ------------------------ */}
      <RelevanceRules />

      {/* ------------------------------- firm ------------------------------- */}
      <section className="rounded-card border border-black/8 bg-paper-50 p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="display text-[18px] text-text-on-paper">Paket</h2>
            <p className="cite mt-1.5 text-text-on-paper-muted">
              {panel.plan.nameTr} paketi
              {panel.trialDaysLeft > 0 ? ` · deneme, ${panel.trialDaysLeft} gün kaldı` : ''}
            </p>
          </div>
          <Link
            href="/panel/paket"
            className="shrink-0 rounded-full border border-black/15 px-4 py-2.5 text-[13.5px] text-text-on-paper transition-colors hover:border-black/30 hover:bg-black/[0.03]"
          >
            Paket ve ödeme
          </Link>
        </div>
        <p className="mt-4 text-[12.5px] leading-[1.65] text-text-on-paper-muted">
          Bildirim tercihleriniz kişiseldir ve{' '}
          <Link href="/panel/hesap#bildirimler" className="text-text-on-paper underline underline-offset-4">
            Hesabım
          </Link>{' '}
          sayfasında durur: bir ortağın, bir çalışanın gelen kutusuna ne düşeceğini ayarladığı bir düzen yok.
        </p>
      </section>
    </div>
  );
}

function PlanChip({ label }: { label: string }) {
  return (
    <span className="cite inline-flex items-center gap-1 rounded-full border border-black/15 px-2 py-0.5 text-[10.5px] font-normal text-text-on-paper-muted">
      <svg width="9" height="10" viewBox="0 0 9 10" fill="none" aria-hidden>
        <rect x="1" y="4.2" width="7" height="5" rx="1" stroke="currentColor" strokeWidth="1.1" />
        <path d="M2.6 4.2V3a1.9 1.9 0 0 1 3.8 0v1.2" stroke="currentColor" strokeWidth="1.1" />
      </svg>
      {label}
    </span>
  );
}

function Row({
  title,
  note,
  state,
  action,
}: {
  title: string;
  note: string;
  state: { label: string; tone: 'ok' | 'urgent' | 'muted' };
  action?: React.ReactNode;
}) {
  const tone =
    state.tone === 'urgent'
      ? 'bg-seal-500/10 text-seal-600'
      : state.tone === 'ok'
        ? 'bg-verdict-500/10 text-verdict-600'
        : 'bg-black/[0.05] text-text-on-paper-muted';
  return (
    <li className="flex flex-wrap items-center gap-4 py-3.5 first:pt-0">
      <div className="min-w-0 flex-1 basis-[260px]">
        <p className="text-[14px] text-text-on-paper">{title}</p>
        <p className="mt-0.5 text-[12.5px] leading-[1.6] text-text-on-paper-muted">{note}</p>
        {action && <div className="mt-1.5">{action}</div>}
      </div>
      <span className={`cite shrink-0 rounded-full px-2.5 py-1 ${tone}`}>{state.label}</span>
    </li>
  );
}
