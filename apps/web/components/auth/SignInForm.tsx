'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ApiError, api, saveSession, sessionFrom, type SessionResponse } from '@/lib/api';
import { Field, FormError, SubmitButton } from './FormParts';

/**
 * Signing in with a username and a password.
 *
 * There used to be a Google button here and nothing else, and the page said so
 * proudly: "Mevzudar'ın ayrı bir şifresi yok." It was a defensible trade - no
 * password to store, no reset mail, no breach list - and it cost more than it
 * saved. Every lawyer had to have a Google account, which a Turkish office
 * running on Microsoft 365 or its own domain does not; and identity was the one
 * part of the system that could not move to Turkey with the data.
 *
 * The form asks for exactly two things, because exactly two are stored. There is
 * no email field, and that is not an omission: without an address on file there
 * is nothing to leak and nothing to be phished at. It is also why the way back
 * from a forgotten password is a recovery code rather than a link.
 */
export function SignInForm() {
  const router = useRouter();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setNote(null);
    setBusy(true);

    try {
      const response = await api<SessionResponse>('/giris', {
        method: 'POST',
        auth: false,
        body: { kullaniciAdi: username, sifre: password },
      });
      saveSession(sessionFrom(response));
      router.push('/panel');
    } catch (problem) {
      const failure = problem instanceof ApiError ? problem : null;
      setError(failure?.message ?? 'Giriş yapılamadı.');
      // The API answers every failed sign-in identically on purpose, so the
      // extra sentence it sends is the only help there is to give.
      const hint = failure?.body['notTr'];
      setNote(typeof hint === 'string' ? hint : null);
      setBusy(false);
    }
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
        label="Şifre"
        name="sifre"
        type="password"
        autoComplete="current-password"
        value={password}
        onChange={setPassword}
        required
      />

      <FormError message={error} note={note} />

      <SubmitButton busy={busy} busyLabel="Giriş yapılıyor…">
        Giriş yap
      </SubmitButton>

      <p className="text-[12.5px] leading-[1.65] text-text-on-paper-muted">
        Şifrenizi mi unuttunuz?{' '}
        <Link href="/sifre-kurtarma" className="text-text-on-paper underline underline-offset-4">
          Kurtarma kodunuzla sıfırlayın
        </Link>
        . Adresinizi tutmadığımız için size sıfırlama bağlantısı gönderemeyiz; büronuzun sahibi de
        panelden şifrenizi sıfırlayabilir.
      </p>
    </form>
  );
}
