'use client';

import { useState } from 'react';
import { Dialog, DialogButton } from '@/components/ui/Dialog';
import { cleanPassword, guideFor, MAILBOX_GUIDES } from '@/lib/mailbox-guides';
import { MAILBOX_VIDEO_POSTER, MAILBOX_VIDEO_SRC } from '@/lib/mailbox-video';

/**
 * Connecting the firm's sending mailbox - as a guide, not a form.
 *
 * The first version of this dialog was every SMTP field with a note per
 * provider: correct, and a wall for the people it is for. A lawyer does not know
 * what SMTP, a port or STARTTLS is, and should not have to. So the dialog asks
 * for two things and works out the rest:
 *
 *   1. The address. The API reads the domain's MX records and says which
 *      provider it is and which servers to try (`POST /ayarlar/posta/saglayici`).
 *   2. A password - and for the providers that refuse the account's own password
 *      over SMTP, which is most of them, the steps to get the one they accept,
 *      with a button opening each page (lib/mailbox-guides.ts).
 *
 * Then it tries. For a firm on hosting that can be several candidates
 * (`mail.<domain>` on 465, then 587, then the MX host), and a candidate that
 * cannot be reached is simply the next one; a refused password stops at once,
 * because trying it against another server would only spend the rate limit.
 * The server, port and encryption stay reachable under "Gelişmiş" for the firm
 * whose IT person handed them a sheet of settings.
 *
 * The API still tests everything before it stores it; nothing here decides that
 * a mailbox works.
 */

export interface MailboxDraft {
  address: string;
  host: string;
  port: number;
  security: 'tls' | 'starttls';
  username: string;
  password: string;
  /** Set only after a verification has failed on the certificate. */
  allowInvalidCert: boolean;
}

/** `SmtpFailureKind` in packages/delivery, as the API passes it through (`sorun`). */
export type MailboxProblem =
  | 'auth'
  | 'host_not_found'
  | 'unreachable'
  | 'tls_mismatch'
  | 'certificate'
  | 'rejected'
  | 'other';

export interface MailboxAttempt {
  ok: boolean;
  error?: string;
  warnings?: string[];
  /** The failure was the server's certificate, not the login or the address. */
  certificateProblem?: boolean;
  problem?: MailboxProblem;
}

export interface MailboxCandidate {
  host: string;
  port: number;
  security: 'tls' | 'starttls';
}

export interface DetectedMailbox {
  providerId: string;
  candidates: MailboxCandidate[];
  /** Outlook.com / Hotmail: Microsoft no longer accepts any password over SMTP. */
  passwordLoginClosed: boolean;
}

type Step = 'address' | 'detecting' | 'closed' | 'password' | 'connecting' | 'done';

/** Causes after which the next candidate server is worth a try. */
const TRY_NEXT: readonly MailboxProblem[] = ['host_not_found', 'unreachable', 'tls_mismatch'];

const PROVIDER_CHOICES = ['google', 'microsoft', 'yandex', 'hosting', 'zoho', 'icloud', 'yahoo', 'custom'];

function domainOf(address: string): string {
  return address.split('@')[1]?.trim().toLowerCase() ?? '';
}

function looksLikeAddress(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value.trim());
}

/** Where a provider's own server is, when detection could not tell us. */
function defaultCandidates(providerId: string, address: string): MailboxCandidate[] {
  const known: Record<string, MailboxCandidate> = {
    google: { host: 'smtp.gmail.com', port: 465, security: 'tls' },
    microsoft: { host: 'smtp.office365.com', port: 587, security: 'starttls' },
    yandex: { host: 'smtp.yandex.com.tr', port: 465, security: 'tls' },
    zoho: { host: 'smtp.zoho.eu', port: 465, security: 'tls' },
    icloud: { host: 'smtp.mail.me.com', port: 587, security: 'starttls' },
    yahoo: { host: 'smtp.mail.yahoo.com', port: 465, security: 'tls' },
  };
  const one = known[providerId];
  if (one) return [one];
  const domain = domainOf(address);
  if (!domain || providerId === 'custom') return [];
  return [
    { host: `mail.${domain}`, port: 465, security: 'tls' },
    { host: `mail.${domain}`, port: 587, security: 'starttls' },
  ];
}

export function ConnectMailboxDialog({
  onClose,
  onConnected,
  suggestedEmail,
  onSave,
  onTest,
  onDetect,
}: {
  onClose: () => void;
  onConnected: (address: string, host: string) => void;
  suggestedEmail: string;
  /** `PUT /ayarlar/posta` - tests, then stores. */
  onSave: (draft: MailboxDraft) => Promise<MailboxAttempt>;
  /** `POST /ayarlar/posta/dene` - tests, stores nothing. */
  onTest: (draft: MailboxDraft) => Promise<MailboxAttempt>;
  /** `POST /ayarlar/posta/saglayici`. */
  onDetect: (address: string) => Promise<DetectedMailbox>;
}) {
  const [step, setStep] = useState<Step>('address');
  const [address, setAddress] = useState(suggestedEmail);
  const [providerId, setProviderId] = useState('google');
  const [candidates, setCandidates] = useState<MailboxCandidate[]>([]);
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [choosingProvider, setChoosingProvider] = useState(false);
  const [showVideo, setShowVideo] = useState(false);

  // Advanced: the four settings a firm's IT person may have handed them.
  const [advanced, setAdvanced] = useState(false);
  const [host, setHost] = useState('');
  const [port, setPort] = useState(465);
  const [security, setSecurity] = useState<'tls' | 'starttls'>('tls');
  const [username, setUsername] = useState('');

  const [progress, setProgress] = useState('');
  const [lookupFailed, setLookupFailed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [copied, setCopied] = useState(false);
  /**
   * Offered only after a verification has failed on the certificate, and never
   * before. A firm whose password is simply wrong must not be shown a way to
   * weaken TLS instead of fixing it.
   */
  const [certificateCandidate, setCertificateCandidate] = useState<MailboxCandidate | null>(null);
  const [allowInvalidCert, setAllowInvalidCert] = useState(false);

  const guide = guideFor(providerId);
  const onHosting = providerId === 'hosting' || providerId === 'custom';

  function chooseProvider(id: string, found: MailboxCandidate[] = defaultCandidates(id, address)) {
    setProviderId(id);
    setCandidates(found);
    const first = found[0];
    setHost(first?.host ?? '');
    setPort(first?.port ?? 587);
    setSecurity(first?.security ?? 'starttls');
    setUsername(address.trim());
    setAdvanced(id === 'custom' || (found.length === 0 && id === 'hosting'));
    setError(null);
    setCertificateCandidate(null);
    setAllowInvalidCert(false);
    setChoosingProvider(false);
  }

  async function detect() {
    const typed = address.trim();
    if (!looksLikeAddress(typed)) {
      setError('Bu bir e-posta adresine benzemiyor. Örnek: avukat@buroadi.av.tr');
      return;
    }
    setError(null);
    setStep('detecting');
    try {
      const found = await onDetect(typed);
      if (found.passwordLoginClosed) {
        setStep('closed');
        return;
      }
      // For hosting, an empty list is an answer: the API looked and neither
      // `mail.<domain>` nor the MX host exists, so trying them would spend two
      // rate-limited attempts on a certain failure. Ask for the server instead.
      chooseProvider(
        found.providerId,
        found.candidates.length > 0 || found.providerId === 'hosting'
          ? found.candidates
          : defaultCandidates(found.providerId, typed),
      );
    } catch {
      // Not a provider list in disguise. Until 2026-10-02 a failed lookup fell
      // straight through to "pick your provider", which looked like the dialog
      // had never meant to find it. Say it failed, offer the retry first.
      setLookupFailed(true);
      setStep('address');
      return;
    }
    setLookupFailed(false);
    setStep('password');
  }

  function draftFor(candidate: MailboxCandidate, allowCert: boolean): MailboxDraft {
    return {
      address: address.trim(),
      host: candidate.host.trim(),
      port: candidate.port,
      security: candidate.security,
      username: (advanced && username.trim()) || address.trim(),
      password: cleanPassword(providerId, password),
      allowInvalidCert: allowCert,
    };
  }

  function explain(result: MailboxAttempt): string {
    switch (result.problem) {
      case 'auth':
        return guide.authFailureTr;
      case 'host_not_found':
      case 'unreachable':
      case 'tls_mismatch':
        return onHosting
          ? 'Posta sunucunuza ulaşamadık. Hosting firmanızın “e-posta ayarları” ya da “bağlantı bilgileri” sayfasında “Giden sunucu (SMTP)” diye yazan adı aşağıdaki gelişmiş ayarlara yazın; bilmiyorsanız hosting firmanıza “SMTP sunucu adı nedir?” diye sorun.'
          : 'Sağlayıcınızın sunucusuna şu an ulaşılamadı. Birkaç dakika sonra tekrar deneyin.';
      default:
        return result.error ?? 'Bağlantı kurulamadı.';
    }
  }

  async function connect() {
    setError(null);
    setWarnings([]);
    const allowCert = certificateCandidate !== null && allowInvalidCert;
    const list: MailboxCandidate[] = certificateCandidate
      ? [certificateCandidate]
      : advanced
        ? [{ host, port, security }]
        : candidates;

    if (list.length === 0 || !list[0]?.host.trim()) {
      setAdvanced(true);
      setError('Sunucu adını bilmiyoruz. Aşağıdaki gelişmiş ayarlara yazın.');
      return;
    }

    setStep('connecting');
    try {
      // One candidate: saving tests it anyway, so one request. Several: test
      // each until one answers, then save that one.
      let chosen: MailboxCandidate | null = null;
      let last: MailboxAttempt | null = null;
      if (list.length === 1) {
        chosen = list[0] as MailboxCandidate;
      } else {
        for (const [index, candidate] of list.entries()) {
          setProgress(`Sunucu deneniyor (${index + 1}/${list.length})…`);
          last = await onTest(draftFor(candidate, allowCert));
          if (last.ok) {
            chosen = candidate;
            break;
          }
          if (last.certificateProblem || !TRY_NEXT.includes(last.problem ?? 'other')) break;
        }
      }

      if (!chosen) {
        fail(last ?? { ok: false }, list[list.length - 1] as MailboxCandidate);
        return;
      }

      setProgress('Bağlantı kaydediliyor…');
      const saved = await onSave(draftFor(chosen, allowCert));
      setWarnings(saved.warnings ?? []);
      if (!saved.ok) {
        fail(saved, chosen);
        return;
      }
      onConnected(address.trim(), chosen.host);
      setStep('done');
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Bağlantı kurulamadı.');
      setStep('password');
    }
  }

  function fail(result: MailboxAttempt, candidate: MailboxCandidate) {
    setWarnings(result.warnings ?? []);
    if (result.certificateProblem) {
      setCertificateCandidate(candidate);
      setError(null);
    } else {
      setCertificateCandidate(null);
      setError(explain(result));
      if (onHosting && TRY_NEXT.includes(result.problem ?? 'other')) setAdvanced(true);
    }
    setStep('password');
  }

  // ------------------------------------------------------------------ done
  if (step === 'done') {
    return (
      <Dialog
        open
        onClose={onClose}
        size="sm"
        eyebrow="Tamamlandı"
        title="Posta kutunuz bağlandı"
        description={
          <>
            Onayladığınız iletiler artık <span className="cite text-text-on-paper">{address.trim()}</span>{' '}
            adresinden çıkacak. Şifreniz şifrelenerek saklandı ve hiçbir ekranda geri gösterilmez.
          </>
        }
        footer={
          <DialogButton variant="primary" onClick={onClose}>
            Tamam
          </DialogButton>
        }
      >
        {warnings.length > 0 ? <Warnings items={warnings} /> : null}
      </Dialog>
    );
  }

  // ------------------------------------------------ Outlook.com / Hotmail
  if (step === 'closed') {
    return (
      <Dialog
        open
        onClose={onClose}
        size="md"
        eyebrow="Bu adres bağlanamıyor"
        title="Outlook.com ve Hotmail adresleri bağlanamaz"
        description="Microsoft, kişisel Outlook.com ve Hotmail hesaplarından başka uygulamaların şifreyle e-posta göndermesini kapattı. Bu, uygulama şifresi için de geçerli; bizim ya da sizin açabileceğiniz bir ayar yok."
        footer={
          <>
            <DialogButton variant="quiet" onClick={onClose}>
              Kapat
            </DialogButton>
            <DialogButton
              variant="primary"
              onClick={() => {
                setAddress('');
                setStep('address');
              }}
            >
              Başka bir adres yaz
            </DialogButton>
          </>
        }
      >
        <p className="text-[13.5px] leading-[1.65] text-text-on-paper">
          Büronuzun kendi alan adlı adresini (ör. <span className="cite">avukat@buroadi.av.tr</span>)
          ya da bir Gmail adresini kullanabilirsiniz. Müvekkilleriniz iletiyi hangi adresten
          görmek istiyorsanız o adresi yazın.
        </p>
      </Dialog>
    );
  }

  // ------------------------------------------------------- 1. the address
  if (step === 'address' || step === 'detecting') {
    const busy = step === 'detecting';
    return (
      <Dialog
        open
        onClose={onClose}
        size="md"
        eyebrow="Adım 1 / 2"
        title="Müvekkillerinize hangi adresten e-posta gitsin?"
        description="Büronuzun kullandığı e-posta adresini yazın. Hangi sağlayıcıda olduğunu biz buluruz ve size yalnızca yapmanız gerekeni gösteririz."
        footer={
          <>
            <DialogButton variant="quiet" onClick={onClose}>
              Vazgeç
            </DialogButton>
            <DialogButton variant="primary" onClick={() => void detect()} disabled={busy || !address.trim()}>
              {busy ? 'Adresinize bakıyoruz…' : 'Devam'}
            </DialogButton>
          </>
        }
      >
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void detect();
          }}
        >
          <label htmlFor="posta-adres" className="block text-[13px] font-medium text-text-on-paper">
            E-posta adresi
          </label>
          <input
            id="posta-adres"
            type="email"
            autoComplete="email"
            autoFocus
            placeholder="avukat@buroadi.av.tr"
            value={address}
            onChange={(event) => {
              setAddress(event.target.value);
              setError(null);
            }}
            className={INPUT + ' mt-1.5 text-[15px]'}
          />
        </form>
        {error ? <ErrorBox text={error} /> : null}
        {lookupFailed && !busy ? (
          <div role="alert" className="mt-3 rounded-xl border border-brass-400/40 bg-brass-400/[0.08] px-4 py-3">
            <p className="text-[13px] leading-[1.6] text-text-on-paper">
              Adresinizin sağlayıcısını şu an bulamadık; bağlantıda bir sorun olabilir.
            </p>
            <div className="mt-2.5 flex flex-wrap items-center gap-4">
              <button
                type="button"
                onClick={() => void detect()}
                className="rounded-full bg-ink-900 px-4 py-1.5 text-[12.5px] font-medium text-white"
              >
                Tekrar dene
              </button>
              <button
                type="button"
                onClick={() => {
                  setLookupFailed(false);
                  chooseProvider('hosting');
                  setChoosingProvider(true);
                  setStep('password');
                }}
                className="text-[12.5px] text-text-on-paper-muted underline underline-offset-4 hover:text-text-on-paper"
              >
                Sağlayıcımı kendim seçeyim
              </button>
            </div>
          </div>
        ) : null}
        <VideoLink open={showVideo} onToggle={() => setShowVideo((value) => !value)} />
        <Reassurance />
      </Dialog>
    );
  }

  // --------------------------------------------- 2. password, then connect
  const connecting = step === 'connecting';
  const passwordReady = cleanPassword(providerId, password).length > 0;

  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      eyebrow="Adım 2 / 2"
      title={guide.appPassword ? 'Bir uygulama şifresi alın ve yapıştırın' : 'Şifrenizi girin'}
      footer={
        <>
          <DialogButton
            variant="quiet"
            onClick={() => {
              setStep('address');
              setError(null);
              setCertificateCandidate(null);
            }}
            disabled={connecting}
          >
            Geri
          </DialogButton>
          <DialogButton
            variant="primary"
            onClick={() => void connect()}
            disabled={connecting || !passwordReady || (certificateCandidate !== null && !allowInvalidCert)}
          >
            {connecting ? progress || 'Bağlanıyor…' : 'Bağla'}
          </DialogButton>
        </>
      }
    >
      {/* Which provider, and a way out if we guessed wrong. */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-black/8 bg-paper-50 px-4 py-3">
        <p className="text-[13px] leading-[1.55] text-text-on-paper">
          <span className="cite">{address.trim()}</span>
          <span className="text-text-on-paper-muted"> · </span>
          <strong className="font-medium">{guide.nameTr}</strong>
        </p>
        <button
          type="button"
          onClick={() => setChoosingProvider((value) => !value)}
          className="text-[12.5px] text-text-on-paper-muted underline underline-offset-4 hover:text-text-on-paper"
        >
          {choosingProvider ? 'Kapat' : 'Sağlayıcım bu değil'}
        </button>
      </div>

      {choosingProvider ? (
        <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {PROVIDER_CHOICES.map((id) => (
            <button
              key={id}
              type="button"
              onClick={() => chooseProvider(id)}
              className={
                'rounded-xl border px-3 py-2.5 text-left text-[12.5px] leading-[1.4] transition-colors ' +
                (id === providerId
                  ? 'border-ink-900 bg-ink-900 text-white'
                  : 'border-black/12 bg-white text-text-on-paper hover:border-black/30')
              }
            >
              {MAILBOX_GUIDES[id]?.nameTr}
            </button>
          ))}
        </div>
      ) : null}

      <p className="mt-4 text-[13.5px] leading-[1.65] text-text-on-paper">{guide.whyTr}</p>

      {guide.steps.length > 0 ? (
        <ol className="mt-4 space-y-3">
          {guide.steps.map((item, index) => (
            <li key={item.text} className="flex gap-3">
              <span
                aria-hidden
                className="cite flex size-6 shrink-0 items-center justify-center rounded-full bg-ink-900 text-[12px] text-white"
              >
                {index + 1}
              </span>
              <div className="min-w-0 pt-0.5">
                <p className="text-[13.5px] leading-[1.6] text-text-on-paper">{item.text}</p>
                {item.action ? (
                  <a
                    href={item.action.href}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-black/15 bg-white px-3.5 py-1.5 text-[12.5px] font-medium text-text-on-paper transition-colors hover:border-black/35"
                  >
                    {item.action.label}
                    <span aria-hidden>↗</span>
                  </a>
                ) : null}
              </div>
            </li>
          ))}
        </ol>
      ) : null}

      {guide.adminMessageTr ? (
        <div className="mt-4 rounded-xl border border-black/10 bg-white p-4">
          <div className="flex items-center justify-between gap-3">
            <p className="eyebrow text-text-on-paper-muted">Yöneticinize gönderilecek hazır mesaj</p>
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard?.writeText(guide.adminMessageTr?.(address.trim()) ?? '').then(() => {
                  setCopied(true);
                  window.setTimeout(() => setCopied(false), 2500);
                });
              }}
              className="shrink-0 rounded-full border border-black/15 px-3 py-1 text-[12px] text-text-on-paper hover:border-black/35"
            >
              {copied ? 'Kopyalandı ✓' : 'Mesajı kopyala'}
            </button>
          </div>
          <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap font-sans text-[12px] leading-[1.6] text-text-on-paper-muted">
            {guide.adminMessageTr(address.trim())}
          </pre>
        </div>
      ) : null}

      {guide.noteTr ? (
        <p className="mt-4 text-[12.5px] leading-[1.6] text-text-on-paper-muted">{guide.noteTr}</p>
      ) : null}

      <VideoLink open={showVideo} onToggle={() => setShowVideo((value) => !value)} />

      {/* The one field that matters. */}
      <div className="mt-5 rounded-xl border border-ink-900/15 bg-white p-4">
        <label htmlFor="posta-sifre" className="block text-[13.5px] font-medium text-text-on-paper">
          {guide.passwordLabelTr}
        </label>
        <div className="mt-1.5 flex gap-2">
          <input
            id="posta-sifre"
            type={showPassword ? 'text' : 'password'}
            autoComplete="new-password"
            spellCheck={false}
            value={password}
            onChange={(event) => {
              setPassword(event.target.value);
              setError(null);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && passwordReady && !connecting) void connect();
            }}
            className={INPUT + ' text-[15px] tracking-wide'}
          />
          <button
            type="button"
            onClick={() => setShowPassword((value) => !value)}
            className="shrink-0 rounded-xl border border-black/12 px-3 text-[12.5px] text-text-on-paper-muted hover:text-text-on-paper"
          >
            {showPassword ? 'Gizle' : 'Göster'}
          </button>
        </div>
        <p className="mt-1.5 text-[12px] leading-[1.6] text-text-on-paper-muted">{guide.passwordHintTr}</p>
      </div>

      {error ? <ErrorBox text={error} /> : null}

      {/* The one box that unlocks a firm's own server. It appears here, after
          a real failure on a real certificate, and nowhere else. */}
      {certificateCandidate ? (
        <div role="alert" className="mt-3 rounded-xl border border-brass-400/40 bg-brass-400/[0.08] px-4 py-3">
          <p className="text-[13px] leading-[1.6] text-text-on-paper">
            Şifreniz doğru olabilir, ama sunucunun güvenlik sertifikası büronuzun değil hosting
            firmasının adına düzenlenmiş. Paylaşımlı hostingde sık görülür.
          </p>
          <label className="mt-3 flex items-start gap-2.5 text-[12.5px] leading-[1.6] text-text-on-paper">
            <input
              type="checkbox"
              checked={allowInvalidCert}
              onChange={(event) => setAllowInvalidCert(event.target.checked)}
              className="mt-[3px] size-4 shrink-0 accent-[#1a1a1a]"
            />
            <span>
              Yine de bağlan.{' '}
              <span className="text-text-on-paper-muted">
                Bağlantı şifreli kalır; vazgeçilen tek şey karşı sunucunun kimliğinin kanıtıdır. Hosting
                firmanız alan adınıza sertifika tanımladığında bağlantıyı yeniden kurun.
              </span>
            </span>
          </label>
        </div>
      ) : null}

      {warnings.length > 0 ? <Warnings items={warnings} /> : null}

      {onHosting && candidates.length === 0 && !error && !certificateCandidate ? (
        <p className="mt-4 rounded-xl border border-brass-400/30 bg-brass-400/[0.07] px-4 py-3 text-[13px] leading-[1.6] text-text-on-paper">
          Bu adresin posta sunucusunu kendiliğimizden bulamadık. Hosting firmanızın “e-posta ayarları”
          sayfasında “Giden sunucu (SMTP)” diye yazan adı aşağıya yazın; bilmiyorsanız hosting
          firmanıza “SMTP sunucu adı nedir?” diye sormanız yeterli.
        </p>
      ) : null}

      {/* The settings a lawyer never needs and an IT person sometimes insists on. */}
      <details
        open={advanced}
        onToggle={(event) => setAdvanced((event.target as HTMLDetailsElement).open)}
        className="mt-4 rounded-xl border border-black/8 bg-paper-50 px-4 py-3"
      >
        <summary className="cursor-pointer text-[12.5px] text-text-on-paper-muted">
          Gelişmiş: sunucu ayarlarını elle gir
        </summary>
        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field id="posta-sunucu" label="Giden sunucu (SMTP)" value={host} onChange={setHost} placeholder="mail.buroadi.av.tr" />
          <Field
            id="posta-kullanici"
            label="Kullanıcı adı"
            value={username}
            onChange={setUsername}
            placeholder={address.trim()}
          />
          <div>
            <label htmlFor="posta-port" className="block text-[12.5px] font-medium text-text-on-paper">
              Port
            </label>
            <select
              id="posta-port"
              value={`${port}-${security}`}
              onChange={(event) => {
                const [nextPort, nextSecurity] = event.target.value.split('-');
                setPort(Number(nextPort));
                setSecurity(nextSecurity === 'tls' ? 'tls' : 'starttls');
              }}
              className={INPUT + ' mt-1'}
            >
              <option value="465-tls">465 (SSL/TLS)</option>
              <option value="587-starttls">587 (STARTTLS)</option>
              <option value="25-starttls">25 (STARTTLS)</option>
              <option value="2525-starttls">2525 (STARTTLS)</option>
            </select>
          </div>
        </div>
        <p className="mt-2 text-[12px] leading-[1.6] text-text-on-paper-muted">
          Bu alanları doldurursanız otomatik deneme yerine bunlar kullanılır.
        </p>
      </details>

      <Reassurance />
    </Dialog>
  );
}

const INPUT =
  'w-full rounded-xl border border-black/12 bg-white px-3.5 py-2.5 text-[14px] text-text-on-paper outline-none focus:border-seal-500 focus:ring-2 focus:ring-seal-500/20';

function Field({
  id,
  label,
  value,
  onChange,
  placeholder,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
}) {
  return (
    <div>
      <label htmlFor={id} className="block text-[12.5px] font-medium text-text-on-paper">
        {label}
      </label>
      <input
        id={id}
        value={value}
        placeholder={placeholder}
        spellCheck={false}
        onChange={(event) => onChange(event.target.value)}
        className={INPUT + ' mt-1'}
      />
    </div>
  );
}

function ErrorBox({ text }: { text: string }) {
  return (
    <p role="alert" className="mt-3 rounded-xl border border-seal-500/30 bg-seal-500/[0.06] px-4 py-3 text-[13px] leading-[1.6] text-text-on-paper">
      {text}
    </p>
  );
}

function Warnings({ items }: { items: string[] }) {
  return (
    <ul className="mt-3 space-y-1.5">
      {items.map((warning) => (
        <li key={warning} className="flex items-start gap-2 text-[12.5px] leading-[1.6] text-text-on-paper-muted">
          <span aria-hidden className="text-seal-600">!</span>
          {warning}
        </li>
      ))}
    </ul>
  );
}

/** The walkthrough video, opened in place so the steps stay next to it. */
function VideoLink({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  if (!MAILBOX_VIDEO_SRC) return null;
  return (
    <div className="mt-4">
      <button
        type="button"
        onClick={onToggle}
        className="inline-flex items-center gap-2 text-[12.5px] font-medium text-text-on-paper underline underline-offset-4"
      >
        <span aria-hidden className="flex size-5 items-center justify-center rounded-full bg-ink-900 text-[9px] text-white">
          ▶
        </span>
        {open ? 'Videoyu kapat' : 'Nasıl yapılır? Videolu anlatım (1,5 dk)'}
      </button>
      {open ? (
        <video
          src={MAILBOX_VIDEO_SRC}
          poster={MAILBOX_VIDEO_POSTER}
          controls
          autoPlay
          playsInline
          preload="metadata"
          className="mt-3 w-full rounded-xl border border-black/10 bg-black"
        />
      ) : null}
    </div>
  );
}

function Reassurance() {
  return (
    <p className="mt-5 text-[12px] leading-[1.6] text-text-on-paper-muted">
      Bu bağlantı yalnızca sizin onayladığınız iletileri gönderir; gelen kutunuzu okuyamaz. Bağlamak
      gönderim başlatmaz ve istediğiniz an kaldırabilirsiniz.
    </p>
  );
}
