'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { LEGAL_HREFS, LEGAL_TITLES, LEGAL_VERSION } from '@/lib/panel-data';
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
 * `?posta=baglandi|hata` survives from the OAuth redirect this screen used to
 * receive. The mailbox is an SMTP connection now and is saved without leaving
 * the panel, so the parameter is only still honoured for a bookmarked link - and
 * its wording is about fields rather than about a consent screen, because there
 * is no consent screen any more.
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
          Posta kutusu bağlanamadı. Sunucu adı, port, kullanıcı adı ve şifreyi kontrol edip aşağıdan
          yeniden deneyin; hangi alanın yanlış olduğunu deneme sırasında ekranda yazarız.
        </p>
      )}

      {/* ------------------------------ mailbox ----------------------------- */}
      <MailboxCard />

      {/* ------------------------------- legal ------------------------------ */}
      <section className="rounded-card border border-black/8 bg-paper-50 p-6">
        <h2 className="display text-[18px] text-text-on-paper">Sözleşmeler ve KVKK</h2>
        <p className="mt-1.5 text-[13px] leading-[1.65] text-text-on-paper-muted">
          Onayladığınız her metin; sürümü, kabul tarihi, kabul eden kişi ve metnin SHA-256 özetiyle
          birlikte saklanır ve silinmez. Hangi metnin kabul edildiği sonradan değiştirilemez.
        </p>
        <ul className="mt-4 divide-y divide-black/6">
          {/* The two personal texts, which the panel asks for before it opens.
              Listed here because the firm - not us - has to be able to show
              them, and a register nobody can read is not a register. */}
          {(['kvkk_aydinlatma', 'kullanim_kosullari'] as const).map((document) => {
            const accepted = panel.legalAcceptances.find((entry) => entry.document === document);
            return (
              <Row
                key={document}
                title={LEGAL_TITLES[document]}
                note={
                  document === 'kvkk_aydinlatma'
                    ? 'Kişisel verinizi nasıl işlediğimiz. Panele girerken her kullanıcı okuduğunu işaretler; bu bir onay değildir.'
                    : 'Hizmetin kapsamı, deneme ve sorumluluk sınırları. Her kullanıcı kendi adına onaylar.'
                }
                state={
                  accepted
                    ? {
                        label: `${document === 'kvkk_aydinlatma' ? 'Okundu' : 'Onaylandı'} · ${formatDate(accepted.acceptedAt)} · ${accepted.version}`,
                        tone: 'ok',
                      }
                    : { label: document === 'kvkk_aydinlatma' ? 'Okunmadı' : 'Onaylanmadı', tone: 'urgent' }
                }
                action={
                  <Link
                    href={LEGAL_HREFS[document]}
                    target="_blank"
                    className="text-[12.5px] text-text-on-paper-muted underline underline-offset-4 hover:text-text-on-paper"
                  >
                    Metni görüntüle
                  </Link>
                }
              />
            );
          })}
          <Row
            title="Veri İşleyen Sözleşmesi"
            note={
              delivers
                ? 'Müvekkil verisi üzerinde büronuz veri sorumlusu, Mevzudar veri işleyendir. Onaylanmadan müvekkil kaydı oluşturulamaz.'
                : 'Yalnızca müvekkile gönderim açıldığında gerekir.'
            }
            state={
              !delivers
                ? { label: 'Paketinizde kapalı', tone: 'muted' }
                : panel.dpaAcceptedAt
                  ? { label: `Onaylandı · ${formatDate(panel.dpaAcceptedAt)} · ${LEGAL_VERSION}`, tone: 'ok' }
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
            state={{ label: delivers ? 'Şablon hazır' : 'Paketinizde kapalı', tone: 'muted' }}
            action={
              <Link href="/yasal/muvekkil-aydinlatma-sablonu" target="_blank" className="text-[12.5px] text-text-on-paper-muted underline underline-offset-4 hover:text-text-on-paper">
                Şablonu aç
              </Link>
            }
          />
          <Row
            title="Veri sahibi başvuruları"
            note="Müvekkillerinizden gelen dışa aktarma ve silme talepleri; yasal süre otuz gün."
            state={delivers ? { label: 'Bekleyen yok', tone: 'muted' } : { label: 'Paketinizde kapalı', tone: 'muted' }}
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

/**
 * The sending mailbox, in the words of somebody who has never heard of SMTP.
 *
 * Four states and each says what to do next: not in this package, not
 * connected (and who can connect it), connected, connected but the last send
 * failed. The protocol, the port and the promise that the inbox cannot be read
 * are in the dialog and on the help page; this card is a status and a button.
 *
 * Connecting is the owner's alone - the API refuses anybody else
 * (`MAILBOX_ADMIN_ROLES`) - so a lawyer is told whom to ask rather than being
 * handed a dialog that ends in a 403.
 */
function MailboxCard() {
  const panel = usePanel();
  const delivers = panel.allows('mailbox');
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function disconnect() {
    setBusy(true);
    setProblem(null);
    try {
      await panel.disconnectMailbox();
      setConfirming(false);
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'Bağlantı kaldırılamadı.');
    } finally {
      setBusy(false);
    }
  }

  const action = !delivers ? (
    <button
      type="button"
      onClick={() => panel.openUpgrade('mailbox')}
      className="shrink-0 rounded-full border border-dashed border-black/20 px-4 py-2.5 text-[13.5px] text-text-on-paper-muted transition-colors duration-200 hover:border-black/35 hover:text-text-on-paper"
    >
      Posta kutusu bağla
    </button>
  ) : !panel.isOwner ? null : panel.mailbox ? (
    <button
      type="button"
      onClick={panel.openMailbox}
      className="shrink-0 rounded-full border border-black/15 px-4 py-2.5 text-[13.5px] text-text-on-paper transition-colors duration-200 hover:border-black/30 hover:bg-black/[0.03]"
    >
      Değiştir
    </button>
  ) : (
    <button
      type="button"
      onClick={panel.openMailbox}
      className="shrink-0 rounded-full bg-ink-900 px-5 py-2.5 text-[13.5px] font-medium text-white transition-opacity duration-200 hover:opacity-90"
    >
      Posta kutusu bağla
    </button>
  );

  return (
    <section id="posta-kutusu" className="rounded-card border border-black/8 bg-paper-50 p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h2 className="display flex items-center gap-2.5 text-[18px] text-text-on-paper">
            Gönderim posta kutusu
            {!delivers && <PlanChip label="Büro" />}
          </h2>
          <p className="mt-1.5 max-w-[52ch] text-[13.5px] leading-[1.65] text-text-on-paper-muted">
            Müvekkillerinize giden e-postalar büronuzun kendi adresinden çıkar. Adresinizi yazarsınız,
            gerisini adım adım biz gösteririz; yaklaşık iki dakika sürer.
          </p>
        </div>
        {action}
      </div>

      {delivers && panel.mailbox && (
        <div
          className={
            'mt-5 flex flex-wrap items-center gap-3 rounded-xl border px-4 py-3 ' +
            (panel.mailbox.lastError
              ? 'border-seal-500/30 bg-seal-500/[0.06]'
              : 'border-verdict-500/25 bg-verdict-500/[0.05]')
          }
        >
          <span aria-hidden className={panel.mailbox.lastError ? 'text-seal-600' : 'text-verdict-600'}>
            {panel.mailbox.lastError ? '!' : '✓'}
          </span>
          <div className="min-w-0 flex-1 text-[13px] leading-[1.6] text-text-on-paper">
            <p>
              <span className="cite">{panel.mailbox.email}</span> bağlı · {formatDate(panel.mailbox.connectedAt)}
            </p>
            {panel.mailbox.lastError ? (
              <p className="mt-1 text-[12.5px] text-text-on-paper-muted">
                Son gönderim başarısız oldu: {panel.mailbox.lastError} Şifreyi değiştirdiyseniz ya da
                uygulama şifresini sildiyseniz “Değiştir” ile yeniden bağlayın.
              </p>
            ) : null}
          </div>
          {panel.isOwner ? (
            confirming ? (
              <span className="flex items-center gap-2 text-[12.5px]">
                <span className="text-text-on-paper">Kaldırılsın mı?</span>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void disconnect()}
                  className="font-semibold text-seal-600 underline underline-offset-4"
                >
                  Evet, kaldır
                </button>
                <button
                  type="button"
                  onClick={() => setConfirming(false)}
                  className="text-text-on-paper-muted underline underline-offset-4"
                >
                  Vazgeç
                </button>
              </span>
            ) : (
              <button
                type="button"
                onClick={() => setConfirming(true)}
                className="text-[12.5px] text-text-on-paper-muted underline underline-offset-4 hover:text-seal-600"
              >
                Bağlantıyı kaldır
              </button>
            )
          ) : null}
        </div>
      )}
      {delivers && !panel.mailbox && (
        <div className="mt-5 flex items-center gap-3 rounded-xl border border-brass-400/30 bg-brass-400/[0.07] px-4 py-3">
          <span aria-hidden className="text-[15px]">⚠</span>
          <p className="text-[13px] leading-[1.6] text-text-on-paper">
            {panel.isOwner
              ? 'Henüz bağlı bir adres yok. Onayladığınız taslaklar siz bağlayana kadar gönderilmez.'
              : 'Henüz bağlı bir adres yok. Posta kutusunu büro yöneticisi bağlar; onayladığınız taslaklar o zamana kadar bekler.'}
          </p>
        </div>
      )}
      {problem ? (
        <p role="alert" className="mt-3 text-[12.5px] text-seal-600">
          {problem}
        </p>
      ) : null}
      {!delivers && (
        <p className="mt-5 rounded-xl bg-black/[0.03] px-4 py-3 text-[13px] leading-[1.6] text-text-on-paper-muted">
          Müvekkile gönderim şu an paketinizde kapalı, dolayısıyla bağlanacak bir posta kutusu da yok.
          Onayladığınız özetler arşivinizde durur.
        </p>
      )}
      {delivers ? (
        <p className="mt-4 text-[12.5px] text-text-on-paper-muted">
          Takıldığınız bir yer mi var?{' '}
          <Link href="/panel/yardim#posta-kutusu" className="text-text-on-paper underline underline-offset-4">
            Adım adım anlatım
          </Link>
        </p>
      ) : null}
    </section>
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
