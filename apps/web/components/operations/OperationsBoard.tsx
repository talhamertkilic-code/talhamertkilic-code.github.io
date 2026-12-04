'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  VERDICT_TR,
  ago,
  clock,
  verdict,
  type OperationsSnapshot,
} from '@/lib/operations';

/**
 * The robots, on one screen.
 *
 * Built for the question actually asked - "did the data come in, and when?" -
 * so the first thing on the page is a sentence answering it, and everything
 * underneath is the evidence. The order is deliberate: what is wrong, then when
 * we last pulled anything, then source by source. A dashboard that opens with a
 * chart makes you hunt for the fault.
 *
 * The token lives in this browser and nowhere else. It is typed once, kept in
 * localStorage and sent as a bearer - which is why the page is worth deploying
 * anywhere: it holds no secret of its own and reads an endpoint that carries no
 * tenant data.
 */

const TOKEN_KEY = 'mz_ops_token';
const API_KEY = 'mz_ops_api';
const REFRESH_MS = 60_000;

export function OperationsBoard() {
  const [apiBase, setApiBase] = useState('');
  const [token, setToken] = useState('');
  const [snapshot, setSnapshot] = useState<OperationsSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [now, setNow] = useState(() => new Date());

  // Read once on mount rather than during render: localStorage does not exist
  // while this is prerendered, and a page that throws there never hydrates.
  // The lint rule below is about state that could be derived during render;
  // this cannot be - the value lives in the browser, which is not there yet.
  useEffect(() => {
    try {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setToken(localStorage.getItem(TOKEN_KEY) ?? '');
      // The API's address, when nobody has typed one yet. On the real site the
      // page's own origin is the wrong answer - /operasyon there is this page,
      // not the API - so a build names it (NEXT_PUBLIC_API_ORIGIN, inlined at
      // build time). Locally the site is on 3100 and the API on 3000.
      setApiBase(
        localStorage.getItem(API_KEY) ??
          process.env.NEXT_PUBLIC_API_ORIGIN ??
          window.location.origin.replace(':3100', ':3000'),
      );
    } catch {
      // A browser with storage blocked still works; it just asks every time.
    }
  }, []);

  const load = useCallback(async () => {
    if (!token || !apiBase) return;
    setLoading(true);
    setError(null);
    try {
      const response = await fetch(`${apiBase.replace(/\/+$/, '')}/operasyon`, {
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store',
      });
      if (response.status === 401) {
        const body = (await response.json().catch(() => ({}))) as { ipucuTr?: string };
        throw new Error(body.ipucuTr ?? 'Anahtar kabul edilmedi.');
      }
      if (!response.ok) throw new Error(`Sunucu ${response.status} döndü.`);
      setSnapshot((await response.json()) as OperationsSnapshot);
      setNow(new Date());
    } catch (caught) {
      // The most likely failure by far, and the least obvious from a stack
      // trace: the API is simply not running.
      setError(caught instanceof Error ? caught.message : 'Bağlanamadım.');
    } finally {
      setLoading(false);
    }
  }, [apiBase, token]);

  // `load` marks itself as loading before it awaits, which is the point of it.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
    const timer = setInterval(() => void load(), REFRESH_MS);
    return () => clearInterval(timer);
  }, [load]);

  /**
   * Back to the form.
   *
   * A key that stopped working used to leave the page showing an error with no
   * way to type another one, because the form only appears when there is no key
   * at all. Clearing it is the whole fix and it belongs next to the error.
   */
  function forget() {
    setToken('');
    setSnapshot(null);
    setError(null);
    try {
      localStorage.removeItem(TOKEN_KEY);
    } catch {
      // Nothing to clear if storage was never available.
    }
  }

  function remember(nextToken: string, nextApi: string) {
    setToken(nextToken);
    setApiBase(nextApi);
    try {
      localStorage.setItem(TOKEN_KEY, nextToken);
      localStorage.setItem(API_KEY, nextApi);
    } catch {
      // Not fatal: the values stay in memory for this visit.
    }
  }

  if (!token) return <Unlock onUnlock={remember} apiBase={apiBase} />;

  return (
    <div className="mx-auto max-w-[1100px] px-5 py-10 sm:px-8">
      <header className="flex flex-wrap items-baseline justify-between gap-3">
        <div>
          <p className="eyebrow text-text-on-ink-muted">Operasyon</p>
          <h1 className="display mt-1 text-[28px] text-text-on-ink">Robotlar ne yaptı?</h1>
        </div>
        <p className="cite text-text-on-ink-muted">
          {snapshot ? `okundu ${clock(snapshot.takenAt)}` : loading ? 'okunuyor…' : '—'}
          {' · '}
          <button type="button" onClick={() => void load()} className="underline underline-offset-4">
            yenile
          </button>
        </p>
      </header>

      {error && (
        <div className="mt-6 rounded-card border border-seal-500/40 bg-seal-900/20 p-4">
          <p className="text-[14px] leading-[1.6] text-text-on-ink">{error}</p>
          <p className="cite mt-2 text-text-on-ink-muted">API adresi: {apiBase || '—'}</p>
          <button
            type="button"
            onClick={forget}
            className="mt-3 rounded-full border border-white/20 px-4 py-2 text-[13px] text-text-on-ink transition-colors duration-300 hover:bg-white/[0.06]"
          >
            Anahtarı ve adresi yeniden gir
          </button>
        </div>
      )}

      {snapshot && (
        <>
          <Verdict snapshot={snapshot} now={now} />
          <Totals snapshot={snapshot} now={now} />
          {snapshot.alerts.length > 0 && <Alerts snapshot={snapshot} now={now} />}
          <Sources snapshot={snapshot} now={now} />
          {snapshot.queues.length > 0 && <Queues snapshot={snapshot} />}
          <Workers snapshot={snapshot} now={now} />
        </>
      )}
    </div>
  );
}

function Verdict({ snapshot, now }: { snapshot: OperationsSnapshot; now: Date }) {
  const broken = snapshot.findings.length > 0;
  return (
    <section
      className={`mt-8 rounded-card border p-6 ${
        broken ? 'border-seal-500/45 bg-seal-900/20' : 'border-verdict-500/35 bg-verdict-500/[0.06]'
      }`}
    >
      <p className="display text-[22px] text-text-on-ink">
        {broken ? 'Sistem çalışmıyor.' : 'Sistem çalışıyor.'}
      </p>
      {broken ? (
        <ul className="mt-3 space-y-1.5 text-[14px] leading-[1.6] text-text-on-ink-muted">
          {snapshot.findings.map((f) => (
            <li key={f}>• {f}</li>
          ))}
        </ul>
      ) : (
        <p className="mt-2 text-[14px] text-text-on-ink-muted">
          En son {ago(snapshot.totals.lastAttemptAt, now)} tarandı, en son belge{' '}
          {ago(snapshot.totals.lastDocumentAt, now)} geldi.
        </p>
      )}
    </section>
  );
}

function Totals({ snapshot, now }: { snapshot: OperationsSnapshot; now: Date }) {
  const t = snapshot.totals;
  const cells: { label: string; value: string; note?: string }[] = [
    { label: 'Son tarama', value: ago(t.lastAttemptAt, now), note: clock(t.lastAttemptAt) },
    { label: 'Son belge', value: ago(t.lastDocumentAt, now), note: clock(t.lastDocumentAt) },
    {
      label: '24 saatte istek',
      value: String(t.attempts24h),
      note: t.failures24h > 0 ? `${t.failures24h} hatalı` : 'hatasız',
    },
    { label: '24 saatte belge', value: String(t.documents24h), note: `${t.summaries24h} özet` },
    // Ours, not the firm's. The page is behind the operator token for exactly
    // this reason, and the panel never imports this module.
    {
      label: 'Yapay zekâ (24 sa)',
      value: `$${t.costUsd24h.toFixed(2)}`,
      note: `30 günde $${t.costUsd30d.toFixed(2)}`,
    },
  ];

  return (
    <section className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
      {cells.map((cell) => (
        <div key={cell.label} className="rounded-card border border-white/10 bg-ink-850/60 p-4">
          <p className="eyebrow text-text-on-ink-muted">{cell.label}</p>
          <p className="display mt-2 text-[22px] text-text-on-ink">{cell.value}</p>
          {cell.note && <p className="cite mt-1 text-text-on-ink-muted">{cell.note}</p>}
        </div>
      ))}
    </section>
  );
}

function Alerts({ snapshot, now }: { snapshot: OperationsSnapshot; now: Date }) {
  return (
    <section className="mt-8">
      <h2 className="eyebrow text-text-on-ink-muted">Açık alarmlar</h2>
      <ul className="mt-3 space-y-2">
        {snapshot.alerts.map((alert) => (
          <li key={alert.id} className="rounded-card border border-white/10 bg-ink-850/60 p-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="cite text-seal-300">{alert.severity.toUpperCase()}</span>
              <span className="cite text-text-on-ink-muted">
                {ago(alert.firstSeenAt, now)} · {alert.occurrenceCount}. kez
                {alert.acknowledged ? ' · üstlenildi' : ''}
                {alert.notified ? '' : ' · HİÇ GÖNDERİLMEDİ'}
              </span>
            </div>
            <p className="mt-1.5 text-[14px] leading-[1.6] text-text-on-ink">{alert.messageTr}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

const TONE: Record<'good' | 'warn' | 'bad' | 'off', string> = {
  good: 'text-verdict-500',
  warn: 'text-amber-400',
  bad: 'text-seal-400',
  off: 'text-text-on-ink-muted/60',
};

function Sources({ snapshot, now }: { snapshot: OperationsSnapshot; now: Date }) {
  return (
    <section className="mt-8">
      <h2 className="eyebrow text-text-on-ink-muted">Kaynaklar</h2>
      <div className="mt-3 overflow-x-auto rounded-card border border-white/10 bg-ink-850">
        <table className="w-full min-w-[640px] border-collapse text-left">
          <thead>
            <tr className="border-b border-white/10 text-[12.5px] text-text-on-ink-muted">
              <th scope="col" className="p-3 font-normal sm:px-4">Kaynak</th>
              <th scope="col" className="p-3 font-normal sm:px-4">Durum</th>
              <th scope="col" className="p-3 font-normal sm:px-4">Son okuma</th>
              <th scope="col" className="p-3 font-normal sm:px-4">Son belge</th>
              <th scope="col" className="p-3 text-right font-normal sm:px-4">7 gün</th>
            </tr>
          </thead>
          <tbody>
            {snapshot.sources.map((source) => {
              const v = verdict(source, now);
              const said = VERDICT_TR[v];
              return (
                <tr key={source.key} className="border-t border-white/[0.06]">
                  <th scope="row" className="p-3 text-[13.5px] font-normal text-text-on-ink sm:px-4">
                    {source.key}
                  </th>
                  <td className={`p-3 text-[13px] sm:px-4 ${TONE[said.tone]}`}>{said.label}</td>
                  <td className="p-3 text-[13px] text-text-on-ink-muted sm:px-4">
                    {ago(source.lastAttemptAt, now)}
                    <span className="cite ml-2 text-text-on-ink-muted/70">{clock(source.lastAttemptAt)}</span>
                  </td>
                  <td className="p-3 text-[13px] text-text-on-ink-muted sm:px-4">
                    {ago(source.lastDocumentAt, now)}
                  </td>
                  <td className="p-3 text-right text-[13px] text-text-on-ink-muted sm:px-4">
                    {source.documents7d}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Queues({ snapshot }: { snapshot: OperationsSnapshot }) {
  return (
    <section className="mt-8">
      <h2 className="eyebrow text-text-on-ink-muted">Kuyrukta bekleyen</h2>
      <ul className="mt-3 flex flex-wrap gap-2">
        {snapshot.queues.map((q) => (
          <li key={q.queue} className="rounded-full border border-white/12 px-3.5 py-1.5 text-[13px] text-text-on-ink">
            {q.queue}: {q.waiting}
            {q.oldestMinutes !== null && (
              <span className="cite ml-2 text-text-on-ink-muted">en eskisi {q.oldestMinutes} dk</span>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

function Workers({ snapshot, now }: { snapshot: OperationsSnapshot; now: Date }) {
  return (
    <section className="mt-8 mb-16">
      <h2 className="eyebrow text-text-on-ink-muted">İşçiler</h2>
      <ul className="mt-3 flex flex-wrap gap-2">
        {snapshot.workers.map((w) => (
          <li
            key={w.role}
            className={`rounded-full border px-3.5 py-1.5 text-[13px] ${
              w.minutesAgo > 20
                ? 'border-seal-500/40 text-seal-300'
                : 'border-white/12 text-text-on-ink-muted'
            }`}
          >
            {w.role} · {ago(w.lastSeenAt, now)}
          </li>
        ))}
      </ul>
    </section>
  );
}

function Unlock({
  onUnlock,
  apiBase,
}: {
  onUnlock: (token: string, apiBase: string) => void;
  apiBase: string;
}) {
  const [value, setValue] = useState('');
  // Null until somebody types: the field shows the address the page worked out
  // (localStorage, then the build's own, then the origin) and follows it while
  // it is still being worked out. Mirroring it into state needed an effect that
  // set state on every change of it, which is a render chasing a render.
  const [typed, setTyped] = useState<string | null>(null);
  const api = typed ?? apiBase;

  return (
    <div className="mx-auto max-w-[460px] px-5 py-24">
      <h1 className="display text-[26px] text-text-on-ink">Operasyon</h1>
      <p className="mt-2 text-[14px] leading-[1.7] text-text-on-ink-muted">
        Operatör anahtarı bu tarayıcıda kalır, sunucuya gönderilmez — yalnızca
        isteğin başlığında taşınır.
      </p>
      <form
        className="mt-6 space-y-3"
        onSubmit={(event) => {
          event.preventDefault();
          if (value.trim().length > 0) onUnlock(value.trim(), api.trim());
        }}
      >
        <label className="block text-[13px] text-text-on-ink-muted">
          API adresi
          <input
            value={api}
            onChange={(event) => setTyped(event.target.value)}
            placeholder="https://api.mevzudar.com"
            className="mt-1 w-full rounded-xl border border-white/12 bg-ink-850 px-4 py-3 text-[14px] text-text-on-ink"
          />
        </label>
        <label className="block text-[13px] text-text-on-ink-muted">
          Operatör anahtarı
          <input
            type="password"
            value={value}
            onChange={(event) => setValue(event.target.value)}
            className="mt-1 w-full rounded-xl border border-white/12 bg-ink-850 px-4 py-3 text-[14px] text-text-on-ink"
          />
        </label>
        <button
          type="submit"
          className="w-full rounded-full bg-white px-5 py-3 text-[14.5px] font-semibold text-ink-900"
        >
          Aç
        </button>
      </form>
    </div>
  );
}
