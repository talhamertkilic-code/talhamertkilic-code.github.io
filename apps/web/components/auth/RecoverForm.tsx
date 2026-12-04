'use client';

import Link from 'next/link';
import { useState } from 'react';
import { ApiError, api, clearSession } from '@/lib/api';
import { Field, FormError, SubmitButton } from './FormParts';

/**
 * The way back in, when there is no address to send a link to.
 *
 * This screen exists because of a decision made one level up: we hold a
 * username and a password hash and nothing else, so the ordinary reset - an
 * email with a link - is not available and never will be. The recovery code
 * takes its place: shown once at registration, stored only as a hash, spent on
 * first use whether or not the reset that follows succeeds.
 *
 * Which means the successful case has to end on a new code, and has to say so
 * as firmly as the first one did. An account that has used its recovery code
 * and not kept the replacement is an account with no way back.
 */
export function RecoverForm() {
  const [username, setUsername] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<{ field: string; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [nextCode, setNextCode] = useState<string | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setNote(null);
    setFieldError(null);

    if (password !== repeat) {
      setFieldError({ field: 'sifreTekrar', message: 'İki şifre birbirini tutmuyor.' });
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
      const failure = problem instanceof ApiError ? problem : null;
      const field = failure?.body['alan'];
      if (typeof field === 'string') {
        setFieldError({ field, message: failure?.message ?? 'Geçersiz değer.' });
      } else {
        setError(failure?.message ?? 'Şifre sıfırlanamadı.');
        const hint = failure?.body['notTr'];
        setNote(typeof hint === 'string' ? hint : null);
      }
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
        error={fieldError?.field === 'yeniSifre' ? fieldError.message : null}
      />
      <Field
        label="Yeni şifre (tekrar)"
        name="sifreTekrar"
        type="password"
        autoComplete="new-password"
        value={repeat}
        onChange={setRepeat}
        required
        error={fieldError?.field === 'sifreTekrar' ? fieldError.message : null}
      />

      <FormError message={error} note={note} />

      <SubmitButton busy={busy} busyLabel="Sıfırlanıyor…">
        Şifreyi sıfırla
      </SubmitButton>

      <p className="text-[12.5px] leading-[1.65] text-text-on-paper-muted">
        Kurtarma kodunuz yoksa büronuzun sahibi panelden şifrenizi sıfırlayabilir. Büro sahibiyseniz
        ve kodunuz da yoksa{' '}
        <Link href="/iletisim" className="text-text-on-paper underline underline-offset-4">
          bize yazın
        </Link>
        ; kimliğinizi doğrulayabildiğimiz bir yol bulunmadığı sürece hesabı açamayız.
      </p>
    </form>
  );
}
