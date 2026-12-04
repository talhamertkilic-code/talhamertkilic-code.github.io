'use client';

import { useSearchParams } from 'next/navigation';
import { TRIAL_PLANS } from '@/lib/product';
import { GoogleButton } from './GoogleButton';

/**
 * Sign in, carrying the package the firm picked.
 *
 * The price table sends the choice in the query string and `ChosenPlan` shows
 * it back, but the choice also has to survive the click: the trial starts on
 * the package named in the `POST /baslangic` that follows the sign-in, and a
 * parameter dropped on the way is a firm that clicked Büro and gets Solo.
 *
 * Only the two packages a trial may run on are carried, and anything else is
 * dropped rather than passed along - the same list the API's schema and
 * `app.sign_up` check, because a value that three layers disagree about is a
 * value one of them will get wrong.
 */
export function StartTrialButton({ label }: { label: string }) {
  const params = useSearchParams();
  const wanted = params.get('paket');
  const paket = TRIAL_PLANS.find((key) => key === wanted);
  const donem = params.get('donem') === 'yearly' ? 'yearly' : null;

  const query = new URLSearchParams();
  if (paket) query.set('paket', paket);
  if (donem) query.set('donem', donem);
  const suffix = query.size > 0 ? `?${query.toString()}` : '';

  return <GoogleButton label={label} href={`/panel${suffix}`} />;
}
