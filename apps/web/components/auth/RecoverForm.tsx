'use client';

import Link from 'next/link';
import { useState } from 'react';
import { ApiError, api, clearSession } from '@/lib/api';
import { Field, FormError, SubmitButton } from './FormParts';

/**
 * Two ways back in from a forgotten password.
 *
 * The first, and the default, is a code mailed to the notification address the
 * member chose to give in the panel (`20261005100000`): ask with the login name,
 * type the eight digits back with a new password. The second is the recovery
 * code shown once at registration, for the member who gave no address or can no
 * longer open it. The address is never the identity - we still sign people in
 * with a login name - it is only where a code can be delivered.
 *
 * The request step answers the same whatever happened, and so does this screen:
 * "if this name has an address, a code is on its way". Saying "no such account"
 * or "no address on file" would tell a stranger who the customers are.
 */
type Method = 'email' | 'recovery';

export function RecoverForm() {
  const [method, setMethod] = useState<Method>('email');

  return (
    <div className="space-y-5">
      <div role="tablist" aria-label="Sıfırlama yolu" className="grid grid-cols-2 gap-1 rounded-full bg-black/[0.05] p-1">
        <MethodTab current={method} value="email" onSelect={setMethod}>
          E-postayla kod
        </MethodTab>
        <MethodTab current={method} value="recovery" onSelect={setMethod}>
          Kurtarma kodu
        </MethodTab>
      </div>

      {method === 'email' ? <EmailCodeForm onUseRecovery={() => setMethod('recovery')} /> : <RecoveryCodeForm />}
    </div>
  );
}

function MethodTab({
  current,
  value,
  onSelect,
  children,
}: {
  current: Method;
  value: Method;
  onSelect: (value: Method) => void;
  children: React.ReactNode;
}) {
  const selected = current === value;
  return (
    <button
      type="button"
      role="tab"
      aria-selected={selected}
      onClick={() => onSelect(value)}
      className={`rounded-full px-3 py-2 text-[13px] font-medium transition-colors ${
        selected ? 'bg-white text-text-on-paper shadow-sm' : 'text-text-on-paper-muted hover:text-text-on-paper'
      }`}
    >
      {children}
    </button>
  );
}

/** Shared by both forms: what an API refusal becomes on screen. */
function useFailure() {
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<{ field: string; message: string } | null>(null);

  function reset() {
    setError(null);
    setNote(null);
    setFieldError(null);
  }

  function show(problem: unknown, fallback: string) {
    const failure = problem instanceof ApiError ? problem : null;
    const field = failure?.body['alan'];
    if (typeof field === 'string') {
      setFieldError({ field, message: failure?.message ?? 'Geçersiz değer.' });
      return;
    }
    if (failure?.status === 429) {
      setError('Çok fazla deneme yapıldı. Lütfen bir süre sonra yeniden deneyin.');
      setNote(null);
      return;
    }
    setError(failure?.message ?? fallback);
    const hint = failure?.body['notTr'];
    setNote(typeof hint === 'string' ? hint : null);
  }

  return { error, note, fieldError, setFieldError, reset, show };
}

function EmailCodeForm({ onUseRecovery }: { onUseRecovery: () => void }) {
  const [step, setStep] = useState<'ask' | 'enter' | 'done'>('ask');
  const [username, setUsername] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [sentNote, setSentNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const failure = useFailure();

  async function ask(event: React.FormEvent) {
    event.preventDefault();
    failure.reset();
    if (!username.trim()) {
      failure.setFieldError({ field: 'kullaniciAdi', message: 'Giriş adı gerekli.' });
      return;
    }
    setBusy(true);
    try {
      const response = await api<{ notTr?: string }>('/sifre/kod-iste', {
        method: 'POST',
        auth: false,
        body: { kullaniciAdi: username.trim() },
      });
      setSentNote(typeof response.notTr === 'string' ? response.notTr : null);
      setStep('enter');
    } catch (problem) {
      failure.show(problem, 'Kod istenemedi.');
    } finally {
      setBusy(false);
    }
  }

  async function reset(event: React.FormEvent) {
    event.preventDefault();
    failure.reset();
    if (code.replace(/\D/g, '').length !== 8) {
      failure.setFieldError({ field: 'kod', message: 'Kod 8 rakamdan oluşur.' });
      return;
    }
    if (password !== repeat) {
      failure.setFieldError({ field: 'sifreTekrar', message: 'İki şifre birbirini tutmuyor.' });
      return;
    }
    setBusy(true);
    try {
      await api('/sifre/kodla-sifirla', {
        method: 'POST',
        auth: false,
        body: { kullaniciAdi: username.trim(), kod: code, yeniSifre: password },
      });
      // Every session on the account has just been revoked, this browser's too.
      clearSession();
      setStep('done');
    } catch (problem) {
      failure.show(problem, 'Şifre sıfırlanamadı.');
    } finally {
      setBusy(false);
    }
  }

  if (step === 'done') {
    return (
      <div className="space-y-5">
        <div className="rounded-xl border border-verdict-500/30 bg-verdict-500/[0.05] p-4">
          <p className="eyebrow text-verdict-600">Şifreniz değiştirildi</p>
          <p className="mt-2 text-[13.5px] leading-[1.6] text-text-on-paper">
            Tüm oturumlarınız kapatıldı. Yeni şifrenizle giriş yapabilirsiniz. Kurtarma kodunuz
            kullanılmadı ve geçerliliğini koruyor.
          </p>
        </div>
        <Link
          href="/giris"
          className="block w-full rounded-full bg-ink-900 px-5 py-3.5 text-center text-[14.5px] font-medium text-white transition-all duration-300 hover:-translate-y-0.5"
        >
          Giriş yap
        </Link>
      </div>
    );
  }

  if (step === 'enter') {
    return (
      <form onSubmit={reset} className="space-y-4" noValidate>
        <div className="rounded-xl border border-black/10 bg-white/60 p-4 text-[13px] leading-[1.6] text-text-on-paper">
          {sentNote ??
            'Bu giriş adına kayıtlı bir bildirim adresi varsa, sıfırlama kodu birkaç dakika içinde oraya gönderilir.'}
        </div>
        <Field
          label="E-postadaki kod"
          name="kod"
          autoComplete="one-time-code"
          inputMode="numeric"
          value={code}
          onChange={setCode}
          required
          hint="8 rakam. Boşluk bırakmanız önemli değil."
          error={failure.fieldError?.field === 'kod' ? failure.fieldError.message : null}
        />
        <Field
          label="Yeni şifre"
          name="yeniSifre"
          type="password"
          autoComplete="new-password"
          value={password}
          onChange={setPassword}
          required
          error={failure.fieldError?.field === 'yeniSifre' ? failure.fieldError.message : null}
        />
        <Field
          label="Yeni şifre (tekrar)"
          name="sifreTekrar"
          type="password"
          autoComplete="new-password"
          value={repeat}
          onChange={setRepeat}
          required
          error={failure.fieldError?.field === 'sifreTekrar' ? failure.fieldError.message : null}
        />

        <FormError message={failure.error} note={failure.note} />

        <SubmitButton busy={busy} busyLabel="Sıfırlanıyor…">
          Şifreyi sıfırla
        </SubmitButton>

        <p className="text-[12.5px] leading-[1.65] text-text-on-paper-muted">
          Kod gelmedi mi? Gereksiz (spam) klasörüne bakın.{' '}
          <button
            type="button"
            onClick={() => {
              failure.reset();
              setCode('');
              setStep('ask');
            }}
            className="text-text-on-paper underline underline-offset-4"
          >
            Yeni kod isteyin
          </button>{' '}
          (dakikada bir) ya da{' '}
          <button type="button" onClick={onUseRecovery} className="text-text-on-paper underline underline-offset-4">
            kurtarma kodunuzu kullanın
          </button>
          .
        </p>
      </form>
    );
  }

  return (
    <form onSubmit={ask} className="space-y-4" noValidate>
      <Field
        label="Giriş adı"
        name="kullaniciAdi"
        autoComplete="username"
        value={username}
        onChange={setUsername}
        required
        hint="Kod, panelde “Hesabım ve bildirimler” sayfasına yazdığınız bildirim adresine gönderilir."
        error={failure.fieldError?.field === 'kullaniciAdi' ? failure.fieldError.message : null}
      />

      <FormError message={failure.error} note={failure.note} />

      <SubmitButton busy={busy} busyLabel="Gönderiliyor…">
        Kodu gönder
      </SubmitButton>

      <p className="text-[12.5px] leading-[1.65] text-text-on-paper-muted">
        Bildirim adresi vermediyseniz e-postayla kod gelmez;{' '}
        <button type="button" onClick={onUseRecovery} className="text-text-on-paper underline underline-offset-4">
          kurtarma kodunuzu kullanın
        </button>{' '}
        ya da büronuzun sahibinden şifrenizi panelden sıfırlamasını isteyin.
      </p>
    </form>
  );
}

/**
 * The recovery code, shown once at registration. A successful reset ends on a
 * new code, said as firmly as the first one was: an account that has used its
 * recovery code and not kept the replacement has one way back fewer.
 */
function RecoveryCodeForm() {
  const [username, setUsername] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [busy, setBusy] = useState(false);
  const [nextCode, setNextCode] = useState<string | null>(null);
  const failure = useFailure();

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    failure.reset();

    if (password !== repeat) {
      failure.setFieldError({ field: 'sifreTekrar', message: 'İki şifre birbirini tutmuyor.' });
      return;
    }

    setBusy(true);
    try {
      const response = await api<{ kurtarmaKodu: string }>('/sifre/kurtar', {
        method: 'POST',
        auth: false,
        body: { kullaniciAdi: username, kurtarmaKodu: code, yeniSifre: password },
      });
      // Every session on the account has just been revoked, including any this
      // browser was holding.
      clearSession();
      setNextCode(response.kurtarmaKodu);
    } catch (problem) {
      failure.show(problem, 'Şifre sıfırlanamadı.');
      setBusy(false);
    }
  }

  if (nextCode) {
    return (
      <div className="space-y-5">
        <div className="rounded-xl border border-verdict-500/30 bg-verdict-500/[0.05] p-4">
          <p className="eyebrow text-verdict-600">Şifreniz değiştirildi</p>
          <p className="mt-2 text-[13.5px] leading-[1.6] text-text-on-paper">
            Eski kurtarma kodunuz kullanıldı ve artık çalışmaz. Yerine geçen yeni kodunuz aşağıda;
            bu da <strong className="font-semibold">bir kez gösterilir</strong>.
          </p>
        </div>

        <p className="cite select-all break-all rounded-xl border border-black/12 bg-white p-4 text-center text-[18px] tracking-[0.12em] text-text-on-paper">
          {nextCode}
        </p>

        <Link
          href="/giris"
          className="block w-full rounded-full bg-ink-900 px-5 py-3.5 text-center text-[14.5px] font-medium text-white transition-all duration-300 hover:-translate-y-0.5"
        >
          Giriş yap
        </Link>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <Field
        label="Giriş adı"
        name="kullaniciAdi"
        autoComplete="username"
        value={username}
        onChange={setUsername}
        required
      />
      <Field
        label="Kurtarma kodu"
        name="kurtarmaKodu"
        autoComplete="one-time-code"
        value={code}
        onChange={setCode}
        required
        hint="Kayıt olurken bir kez gösterilen kod. Büyük/küçük harf ve tireler önemli değil."
      />
      <Field
        label="Yeni şifre"
        name="yeniSifre"
        type="password"
        autoComplete="new-password"
        value={password}
        onChange={setPassword}
        required
        error={failure.fieldError?.field === 'yeniSifre' ? failure.fieldError.message : null}
      />
      <Field
        label="Yeni şifre (tekrar)"
        name="sifreTekrar"
        type="password"
        autoComplete="new-password"
        value={repeat}
        onChange={setRepeat}
        required
        error={failure.fieldError?.field === 'sifreTekrar' ? failure.fieldError.message : null}
      />

      <FormError message={failure.error} note={failure.note} />

      <SubmitButton busy={busy} busyLabel="Sıfırlanıyor…">
        Şifreyi sıfırla
      </SubmitButton>

      <p className="text-[12.5px] leading-[1.65] text-text-on-paper-muted">
        Kurtarma kodunuz yoksa ve bildirim adresi de vermediyseniz büronuzun sahibi panelden şifrenizi
        sıfırlayabilir. Büro sahibiyseniz ve iki yol da kapalıysa{' '}
        <Link href="/iletisim" className="text-text-on-paper underline underline-offset-4">
          bize yazın
        </Link>
        ; kimliğinizi doğrulayabildiğimiz bir yol bulunmadığı sürece hesabı açamayız.
      </p>
    </form>
  );
}
