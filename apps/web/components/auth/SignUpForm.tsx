'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { ApiError, api, saveSession, sessionFrom, type SessionResponse } from '@/lib/api';
import { PLANS, TRIAL, TRIAL_PLANS, formatTry } from '@/lib/product';
import { Field, FormError, SubmitButton } from './FormParts';

/**
 * Creating an account: a name, a password, and the package the trial runs on.
 *
 * No address is asked for and none is stored, which has one consequence the
 * person must be told about before they leave this page rather than after: if
 * they forget the password, we have no way to write to them. So registration
 * ends on the recovery code, shown once, with the screen refusing to move on
 * until they say they have kept it.
 *
 * That last part is deliberate friction. A code shown in a toast that fades is
 * a code nobody wrote down, and the first person to find that out is somebody
 * locked out of their own firm.
 *
 * Three steps, in this order: the account, the recovery code, the package. The
 * package comes last because it is the only one that can be changed afterwards
 * - `PATCH /paket` moves a running trial between Solo and Büro - and because a
 * firm that arrived from the pricing table has already chosen and only has to
 * confirm.
 */
export function SignUpForm() {
  const params = useSearchParams();
  const wanted = params.get('paket');
  const plan = TRIAL_PLANS.find((key) => key === wanted);

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<{ field: string; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [recoveryCode, setRecoveryCode] = useState<string | null>(null);
  const [chosenPlan, setChosenPlan] = useState<string | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setFieldError(null);

    // Checked here as well as by the API, because this one the API cannot
    // check: it never sees the second box.
    if (password !== repeat) {
      setFieldError({ field: 'sifreTekrar', message: 'İki şifre birbirini tutmuyor.' });
      return;
    }

    setBusy(true);
    try {
      const response = await api<SessionResponse & { kurtarmaKodu: string; paket: string }>('/kayit', {
        method: 'POST',
        auth: false,
        body: {
          kullaniciAdi: username,
          sifre: password,
          ...(plan ? { paket: plan } : {}),
        },
      });
      // Signed in already: the account exists and the session came back with it,
      // so the only thing between here and the panel is the code below.
      //
      // Checked rather than trusted: the screen that follows tells somebody to
      // write this down because it will never be shown again, and showing that
      // sentence over an empty value is worse than any error. It happened -
      // measured in a browser on 2026-09-26, when a misconfigured API base made
      // `api()` return an empty success and this line set `undefined`. `api()`
      // now refuses a body it cannot read; this is the second lock on the same
      // door, because of what is behind it.
      if (typeof response.kurtarmaKodu !== 'string' || response.kurtarmaKodu.length === 0) {
        throw new ApiError(0, 'Hesap oluşturuldu ama kurtarma kodu alınamadı. Lütfen bize yazın.');
      }

      saveSession(sessionFrom(response));
      setChosenPlan(response.paket);
      setRecoveryCode(response.kurtarmaKodu);
    } catch (problem) {
      const failure = problem instanceof ApiError ? problem : null;
      const field = failure?.body['alan'];
      if (typeof field === 'string') {
        setFieldError({ field, message: failure?.message ?? 'Geçersiz değer.' });
      } else {
        setError(failure?.message ?? 'Hesap oluşturulamadı.');
      }
      setBusy(false);
    }
  }

  if (recoveryCode) {
    return <RecoveryCodeStep code={recoveryCode} startingPlan={chosenPlan ?? 'solo'} />;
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
        hint="3-32 karakter; İngilizce harf, rakam, nokta, tire ve alt çizgi. E-posta adresi istemiyoruz."
        error={fieldError?.field === 'kullaniciAdi' ? fieldError.message : null}
      />
      <Field
        label="Şifre"
        name="sifre"
        type="password"
        autoComplete="new-password"
        value={password}
        onChange={setPassword}
        required
        hint="En az 10 karakter. Uzunluk, karmaşıklıktan daha çok işe yarar; bir parola cümlesi iyi bir seçimdir."
        error={fieldError?.field === 'sifre' ? fieldError.message : null}
      />
      <Field
        label="Şifre (tekrar)"
        name="sifreTekrar"
        type="password"
        autoComplete="new-password"
        value={repeat}
        onChange={setRepeat}
        required
        error={fieldError?.field === 'sifreTekrar' ? fieldError.message : null}
      />

      <FormError message={error} />

      <SubmitButton busy={busy} busyLabel="Hesap oluşturuluyor…">
        Hesabı oluştur
      </SubmitButton>
    </form>
  );
}

/**
 * The code, once.
 *
 * It is on the screen and nowhere else: the server holds a hash of it, so there
 * is no "show it again". The button is the acknowledgement, and the copy says
 * exactly what it costs to skip.
 */
function RecoveryCodeStep({ code, startingPlan }: { code: string; startingPlan: string }) {
  const [kept, setKept] = useState(false);
  const [copied, setCopied] = useState(false);
  const [done, setDone] = useState(false);

  if (done) return <PlanStep startingPlan={startingPlan} />;

  return (
    <div className="space-y-5">
      <div className="rounded-xl border border-verdict-500/30 bg-verdict-500/[0.05] p-4">
        <p className="eyebrow text-verdict-600">Hesabınız oluşturuldu</p>
        <p className="mt-2 text-[13.5px] leading-[1.6] text-text-on-paper">
          Kurtarma kodunuz aşağıda. <strong className="font-semibold">Bir kez gösterilir.</strong>{' '}
          Şifrenizi unutursanız panelde vereceğiniz bildirim adresine kod isteyebilirsiniz; adres
          vermezseniz ya da e-postanıza ulaşamazsanız hesabınıza dönmenin yolu bu koddur.
        </p>
      </div>

      <div className="rounded-xl border border-black/12 bg-white p-4">
        <p className="cite select-all break-all text-center text-[18px] tracking-[0.12em] text-text-on-paper">
          {code}
        </p>
        <button
          type="button"
          onClick={() => {
            void navigator.clipboard?.writeText(code).then(
              () => setCopied(true),
              // A clipboard a browser refuses is not an error worth a dialog:
              // the code is on the screen and can be written down.
              () => setCopied(false),
            );
          }}
          className="mt-3 w-full rounded-full border border-black/12 px-4 py-2 text-[13px] text-text-on-paper transition-colors duration-200 hover:border-black/25"
        >
          {copied ? 'Kopyalandı' : 'Kopyala'}
        </button>
      </div>

      <label className="flex items-start gap-2.5 text-[13px] leading-[1.6] text-text-on-paper">
        <input
          type="checkbox"
          checked={kept}
          onChange={(event) => setKept(event.target.checked)}
          className="mt-[3px] size-4 shrink-0 accent-[#1a1a1a]"
        />
        <span>Kodu güvenli bir yere kaydettim.</span>
      </label>

      <button
        type="button"
        disabled={!kept}
        onClick={() => setDone(true)}
        className="w-full rounded-full bg-ink-900 px-5 py-3.5 text-[14.5px] font-medium text-white transition-all duration-300 hover:-translate-y-0.5 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:translate-y-0"
      >
        Devam et
      </button>

      <p className="text-[12px] leading-[1.65] text-text-on-paper-muted">
        Panele girdiğinizde{' '}
        <Link href="/yasal/kvkk-aydinlatma" className="text-text-on-paper underline underline-offset-4">
          KVKK Aydınlatma Metni
        </Link>
        ’ni okuduğunuzu işaretlemeniz ve{' '}
        <Link href="/yasal/kullanim-kosullari" className="text-text-on-paper underline underline-offset-4">
          Kullanım Koşulları
        </Link>
        ’nı kabul etmeniz istenir. Müvekkil eklemeden önce ayrıca{' '}
        <Link href="/yasal/veri-isleme-sozlesmesi" className="text-text-on-paper underline underline-offset-4">
          Veri İşleyen Sözleşmesi
        </Link>{' '}
        onaylanır.
      </p>
    </div>
  );
}

/**
 * Which package the trial runs on.
 *
 * Last rather than first, and after the account rather than before it, because
 * this is the only one of the three that can be changed afterwards: the trial
 * runs five days on whichever is chosen here, and `PATCH /paket` moves it
 * between Solo and Büro for as long as it lasts.
 *
 * Since 2026-10-05 both send to clients, so the difference is stated in the two
 * figures that are actually different - people and clients - read from `PLANS`.
 * The processing agreement is mentioned for both: it is asked for the moment the
 * first client is added, on either package.
 */
function PlanStep({ startingPlan }: { startingPlan: string }) {
  const router = useRouter();
  const [chosen, setChosen] = useState(startingPlan);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const choosable = PLANS.filter((plan) => TRIAL_PLANS.some((key) => key === plan.key));

  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      // Only when it differs: the firm was created on `startingPlan`, and a
      // PATCH that changes nothing is a round trip for nothing.
      if (chosen !== startingPlan) {
        await api('/paket', { method: 'PATCH', body: { paket: chosen } });
      }
      router.push('/panel');
    } catch (problem) {
      setError(problem instanceof ApiError ? problem.message : 'Paket seçilemedi.');
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <div>
        <p className="eyebrow text-seal-600">Son adım</p>
        <h2 className="display mt-1 text-[22px] leading-[1.2] text-text-on-paper">
          Hangi pakette deneyeceksiniz?
        </h2>
        <p className="mt-2 text-[13px] leading-[1.65] text-text-on-paper-muted">
          {TRIAL.days} gün ücretsiz, kart bilgisi yok. Deneme boyunca ikisi arasında ücretsiz geçiş
          yapabilirsiniz; süre dolduğunda devam etmek için paket almanız gerekir.
        </p>
      </div>

      <div role="radiogroup" aria-label="Paket" className="space-y-2.5">
        {choosable.map((plan) => {
          const on = chosen === plan.key;
          return (
            <button
              key={plan.key}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => setChosen(plan.key)}
              className={`flex w-full items-start gap-3 rounded-xl border p-4 text-left transition-colors duration-200 ${
                on ? 'border-seal-500 bg-seal-500/[0.06]' : 'border-black/10 bg-white hover:border-black/25'
              }`}
            >
              <span
                aria-hidden
                className={`mt-[3px] size-4 shrink-0 rounded-full border-2 ${
                  on ? 'border-seal-500 bg-seal-500' : 'border-black/25'
                }`}
              />
              <span className="min-w-0 flex-1">
                <span className="flex items-baseline justify-between gap-3">
                  <span className="text-[14px] font-semibold text-text-on-paper">{plan.nameTr}</span>
                  <span className="cite shrink-0 text-text-on-paper-muted">
                    sonrası {formatTry(plan.monthlyMinor ?? 0)} ₺/ay
                  </span>
                </span>
                <span className="mt-1 block text-[12.5px] leading-[1.6] text-text-on-paper-muted">
                  {plan.key === 'solo'
                    ? `Ürünün tamamı ve ${plan.clientLimit} müvekkile kadar gönderim; yalnızca siz. Veri İşleyen Sözleşmesi ilk müvekkili eklerken onaylanır.`
                    : `Solo’daki her şey, artı ${plan.seats} kişiye kadar ekip ve ${plan.clientLimit} müvekkile kadar liste.`}
                </span>
              </span>
            </button>
          );
        })}
      </div>

      <FormError message={error} />

      <button
        type="button"
        disabled={busy}
        onClick={() => void confirm()}
        className="w-full rounded-full bg-ink-900 px-5 py-3.5 text-[14.5px] font-medium text-white transition-all duration-300 hover:-translate-y-0.5 hover:shadow-[0_12px_30px_-14px_rgba(0,0,0,0.6)] disabled:translate-y-0 disabled:cursor-wait disabled:opacity-60 disabled:shadow-none"
      >
        {busy ? 'Kaydediliyor…' : 'Panele geç'}
      </button>
    </div>
  );
}
