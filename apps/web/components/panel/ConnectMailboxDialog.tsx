'use client';

import { useMemo, useState } from 'react';
import { Dialog, DialogButton } from '@/components/ui/Dialog';
import { SMTP_PROVIDERS, providerById, type SmtpProvider } from '@/lib/smtp-providers';

/**
 * Connecting the firm's sending mailbox, over SMTP.
 *
 * This replaced an OAuth consent flow on 2026-09-25, and the reason was reach
 * rather than taste. A grant is per-provider: Google's console, Microsoft's app
 * registration, each with its own review - and a firm whose address is
 * `avukat@buro.av.tr` on its own hosting could connect nothing at all. That is a
 * large share of Turkish practices. Every provider speaks SMTP.
 *
 * The form's whole job is to stop the five fields being five chances to be
 * wrong. Choosing a provider fills four of them; the fifth is a password, and
 * the note under each provider says which password - because "the account
 * password" is the wrong answer for Google, Microsoft, Yandex and Yahoo alike,
 * and all four refuse it with a message that reads like a typo.
 *
 * "Bağlantıyı dene" is separate from saving on purpose: a firm should be able to
 * find out its password is wrong without replacing a working mailbox with a
 * broken one. Saving tests first anyway - the API refuses to store a connection
 * it could not open, because an untested mailbox fails hours later, in the
 * worker, after a lawyer has approved a letter.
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

export interface MailboxAttempt {
  ok: boolean;
  error?: string;
  warnings?: string[];
  /** The failure was the server's certificate, not the login or the address. */
  certificateProblem?: boolean;
}

export function ConnectMailboxDialog({
  onClose,
  onConnected,
  suggestedEmail,
  /**
   * Saves the connection and answers what the API answered. The panel supplies
   * it, so this component works the same against the stand-in data and against
   * `PUT /ayarlar/posta`.
   */
  onSave,
  onTest,
}: {
  onClose: () => void;
  onConnected: (address: string, host: string) => void;
  suggestedEmail: string;
  onSave: (draft: MailboxDraft) => Promise<MailboxAttempt>;
  onTest: (draft: MailboxDraft) => Promise<MailboxAttempt>;
}) {
  const [providerId, setProviderId] = useState<string>('google');
  const provider = useMemo<SmtpProvider>(() => providerById(providerId), [providerId]);

  const [address, setAddress] = useState(suggestedEmail);
  const [host, setHost] = useState(provider.host);
  const [port, setPort] = useState(provider.port);
  const [security, setSecurity] = useState<'tls' | 'starttls'>(provider.security);
  const [username, setUsername] = useState(suggestedEmail);
  const [password, setPassword] = useState('');

  const [busy, setBusy] = useState<'test' | 'save' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [tested, setTested] = useState(false);
  const [done, setDone] = useState(false);
  /**
   * Offered only after a verification has failed on the certificate, and never
   * before. A firm whose password is simply wrong must not be shown a way to
   * weaken TLS instead of fixing it.
   */
  const [certificateProblem, setCertificateProblem] = useState(false);
  const [allowInvalidCert, setAllowInvalidCert] = useState(false);

  /** Choosing a provider fills the settings it knows and leaves what it cannot. */
  function chooseProvider(next: SmtpProvider) {
    setProviderId(next.id);
    setPort(next.port);
    setSecurity(next.security);
    if (next.host) setHost(next.host);
    if (next.usernameIsAddress) setUsername(address);
    setTested(false);
    setError(null);
    setWarnings([]);
  }

  function draft(): MailboxDraft {
    return {
      address: address.trim(),
      host: host.trim(),
      port,
      security,
      username: username.trim(),
      password,
      allowInvalidCert,
    };
  }

  /**
   * `mail.<their domain>`, from the address they just typed.
   *
   * The single most useful thing this form does for a firm on its own hosting.
   * cPanel and Plesk both answer on `mail.<domain>` by default, and the
   * alternative is the firm finding it in a control panel they log into once a
   * year - or guessing, and getting an error that names DNS.
   */
  function suggestHostFrom(value: string): void {
    if (!provider.host && !host.trim()) {
      const domain = value.split('@')[1]?.trim().toLowerCase();
      if (domain && domain.includes('.')) setHost(`mail.${domain}`);
    }
  }

  const incomplete = !address.trim() || !host.trim() || !username.trim() || !password;

  async function run(kind: 'test' | 'save') {
    setBusy(kind);
    setError(null);
    try {
      const result = kind === 'test' ? await onTest(draft()) : await onSave(draft());
      setWarnings(result.warnings ?? []);
      if (!result.ok) {
        setError(result.error ?? 'Bağlantı kurulamadı.');
        setCertificateProblem(result.certificateProblem === true);
        setTested(false);
        return;
      }
      setCertificateProblem(false);
      if (kind === 'test') {
        setTested(true);
      } else {
        onConnected(address.trim(), host.trim());
        setDone(true);
      }
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Bağlantı kurulamadı.');
    } finally {
      setBusy(null);
    }
  }

  if (done) {
    return (
      <Dialog
        open
        onClose={onClose}
        size="sm"
        eyebrow="Bağlandı"
        title="Posta kutunuz bağlandı"
        description={
          <>
            Onayladığınız iletiler artık{' '}
            <span className="cite text-text-on-paper">{address}</span> adresinden çıkacak. Şifreniz
            ayrıca şifrelenerek saklandı ve hiçbir ekranda geri gösterilmez.
          </>
        }
        footer={
          <DialogButton variant="primary" onClick={onClose}>
            Tamam
          </DialogButton>
        }
      />
    );
  }

  return (
    <Dialog
      open
      onClose={onClose}
      size="md"
      eyebrow="Gönderim posta kutusu"
      title="Büronuzun posta kutusunu bağlayın"
      description="Müvekkil e-postaları büronuzun kendi adresinden çıkar. Bunun için sağlayıcınızın giden posta (SMTP) ayarlarını ve bir şifre gireriz."
      footer={
        <>
          <DialogButton variant="quiet" onClick={onClose}>
            Vazgeç
          </DialogButton>
          <DialogButton
            onClick={() => void run('test')}
            disabled={incomplete || busy !== null}
          >
            {busy === 'test' ? 'Deneniyor…' : 'Bağlantıyı dene'}
          </DialogButton>
          <DialogButton
            variant="primary"
            onClick={() => void run('save')}
            disabled={incomplete || busy !== null}
          >
            {busy === 'save' ? 'Kaydediliyor…' : 'Bağla'}
          </DialogButton>
        </>
      }
    >
      <div>
        <label htmlFor="saglayici" className="block text-[13px] font-medium text-text-on-paper">
          Sağlayıcı
        </label>
        <select
          id="saglayici"
          value={providerId}
          onChange={(event) => chooseProvider(providerById(event.target.value))}
          className="mt-1.5 w-full rounded-xl border border-black/12 bg-white px-3.5 py-2.5 text-[14px] text-text-on-paper outline-none focus:border-seal-500 focus:ring-2 focus:ring-seal-500/20"
        >
          {SMTP_PROVIDERS.map((option) => (
            <option key={option.id} value={option.id}>
              {option.nameTr}
              {option.hintTr ? ` — ${option.hintTr}` : ''}
            </option>
          ))}
        </select>

        {provider.noteTr ? (
          <p className="mt-2 rounded-xl border border-black/8 bg-paper-50 px-3.5 py-2.5 text-[12.5px] leading-[1.6] text-text-on-paper-muted">
            {provider.noteTr}
            {provider.helpUrl ? (
              <>
                {' '}
                <a
                  href={provider.helpUrl}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="text-text-on-paper underline underline-offset-4"
                >
                  Sağlayıcının kendi sayfası
                </a>
              </>
            ) : null}
          </p>
        ) : null}
      </div>

      <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <TextBox
          id="adres"
          label="Gönderen adresi"
          value={address}
          onChange={(value) => {
            setAddress(value);
            if (provider.usernameIsAddress) setUsername(value);
            suggestHostFrom(value);
            setTested(false);
          }}
          hint="Müvekkilinizin göreceği adres."
          autoComplete="email"
        />
        <TextBox
          id="kullaniciAdi"
          label="SMTP kullanıcı adı"
          value={username}
          onChange={(value) => {
            setUsername(value);
            setTested(false);
          }}
          hint="Çoğu sağlayıcıda adresin kendisi."
          autoComplete="username"
        />
        <TextBox
          id="sunucu"
          label="Sunucu"
          value={host}
          onChange={(value) => {
            setHost(value);
            setTested(false);
          }}
          hint="Yalnızca sunucu adı: https:// ya da :465 yazmayın."
        />
        <div>
          <label htmlFor="port" className="block text-[13px] font-medium text-text-on-paper">
            Port ve şifreleme
          </label>
          <div className="mt-1.5 flex gap-2">
            <input
              id="port"
              type="number"
              min={1}
              max={65535}
              value={port}
              onChange={(event) => {
                setPort(Number(event.target.value));
                setTested(false);
              }}
              className="w-24 rounded-xl border border-black/12 bg-white px-3 py-2.5 text-[14px] text-text-on-paper outline-none focus:border-seal-500 focus:ring-2 focus:ring-seal-500/20"
            />
            <select
              aria-label="Şifreleme"
              value={security}
              onChange={(event) => {
                setSecurity(event.target.value === 'tls' ? 'tls' : 'starttls');
                setTested(false);
              }}
              className="min-w-0 flex-1 rounded-xl border border-black/12 bg-white px-3 py-2.5 text-[14px] text-text-on-paper outline-none focus:border-seal-500 focus:ring-2 focus:ring-seal-500/20"
            >
              <option value="tls">TLS (genellikle 465)</option>
              <option value="starttls">STARTTLS (genellikle 587)</option>
            </select>
          </div>
          <p className="mt-1.5 text-[12px] leading-[1.6] text-text-on-paper-muted">
            İkisinde de şifreniz açıkta gitmez.
          </p>
        </div>
      </div>

      <div className="mt-3">
        <TextBox
          id="sifre"
          label="Şifre"
          type="password"
          value={password}
          onChange={(value) => {
            setPassword(value);
            setTested(false);
          }}
          hint="Veritabanında ayrıca şifrelenerek saklanır ve hiçbir ekranda geri gösterilmez."
          autoComplete="new-password"
        />
      </div>

      {error ? (
        <div role="alert" className="mt-3 rounded-xl border border-seal-500/30 bg-seal-500/[0.06] px-4 py-3">
          <p className="text-[13px] leading-[1.55] text-text-on-paper">{error}</p>

          {/* The one box that unlocks a firm's own server. It appears here,
              after a real failure on a real certificate, and nowhere else. */}
          {certificateProblem ? (
            <label className="mt-3 flex items-start gap-2.5 border-t border-seal-500/20 pt-3 text-[12.5px] leading-[1.6] text-text-on-paper">
              <input
                type="checkbox"
                checked={allowInvalidCert}
                onChange={(event) => {
                  setAllowInvalidCert(event.target.checked);
                  setTested(false);
                }}
                className="mt-[3px] size-4 shrink-0 accent-[#1a1a1a]"
              />
              <span>
                Sunucunun sertifikası doğrulanamıyor; yine de bağlan.{' '}
                <span className="text-text-on-paper-muted">
                  Kendi sunucunuzda ya da paylaşımlı hostingde beklenen bir durumdur. Bağlantı
                  şifreli kalır; vazgeçilen tek şey karşı tarafın kimliğinin kanıtıdır. Hosting
                  firmanız alan adınıza sertifika tanımladığında bu kutuyu kaldırın.
                </span>
              </span>
            </label>
          ) : null}
        </div>
      ) : null}

      {tested && !error ? (
        <p className="mt-3 rounded-xl border border-verdict-500/30 bg-verdict-500/[0.06] px-4 py-3 text-[13px] text-text-on-paper">
          Bağlantı kuruldu ve giriş kabul edildi. Kaydetmek için “Bağla”ya basın.
        </p>
      ) : null}

      {warnings.length > 0 ? (
        <ul className="mt-3 space-y-1.5">
          {warnings.map((warning) => (
            <li
              key={warning}
              className="flex items-start gap-2 text-[12.5px] leading-[1.6] text-text-on-paper-muted"
            >
              <span aria-hidden className="text-seal-600">!</span>
              {warning}
            </li>
          ))}
        </ul>
      ) : null}

      <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="rounded-xl border border-verdict-500/25 bg-verdict-500/[0.05] p-4">
          <p className="eyebrow text-verdict-600">Bu bağlantının yaptığı</p>
          <p className="mt-2 text-[13px] leading-[1.55] text-text-on-paper">
            Yalnızca sizin onayladığınız iletileri büronuzun adresinden göndermek.
          </p>
        </div>
        <div className="rounded-xl border border-black/8 bg-white p-4">
          <p className="eyebrow text-text-on-paper-muted">Yapamadığı</p>
          <p className="mt-2 text-[13px] leading-[1.55] text-text-on-paper-muted">
            Gelen kutunuzu okumak. SMTP yalnızca gönderim protokolüdür; okuma diye bir komutu
            yoktur. Taslaklarınıza, kişilerinize ve takviminize de erişilmez.
          </p>
        </div>
      </div>

      <p className="mt-4 text-[12px] leading-[1.6] text-text-on-paper-muted">
        Bağlamak gönderim başlatmaz: hiçbir ileti, siz bir taslağı ve alıcı listesini onaylamadan
        çıkmaz. Bağlantıyı istediğiniz an kaldırabilirsiniz; şifre aynı anda silinir.
      </p>
    </Dialog>
  );
}

function TextBox({
  id,
  label,
  value,
  onChange,
  hint,
  type = 'text',
  autoComplete,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  hint?: string;
  type?: 'text' | 'password';
  autoComplete?: string;
}) {
  return (
    <div>
      <label htmlFor={id} className="block text-[13px] font-medium text-text-on-paper">
        {label}
      </label>
      <input
        id={id}
        type={type}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        {...(autoComplete ? { autoComplete } : {})}
        className="mt-1.5 w-full rounded-xl border border-black/12 bg-white px-3.5 py-2.5 text-[14px] text-text-on-paper outline-none focus:border-seal-500 focus:ring-2 focus:ring-seal-500/20"
      />
      {hint ? (
        <p className="mt-1.5 text-[12px] leading-[1.6] text-text-on-paper-muted">{hint}</p>
      ) : null}
    </div>
  );
}
