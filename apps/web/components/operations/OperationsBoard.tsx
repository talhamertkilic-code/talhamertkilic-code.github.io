'use client';

import { useCallback, useEffect, useState } from 'react';
import { ago, clock, type OperationsSnapshot } from '@/lib/operations';
import { healthFrom, problemsFrom, verdictFrom, type Problem } from '@/lib/ops-brain';
import { Details, HealthGrid, TodoList } from './Brain';

/**
 * The operations brain, on one screen.
 *
 * Built for the person who owns the firm: first a sentence (is anything
 * wrong?), then six tiles (the site, the legislation coming in, client e-mail,
 * alarms, the machine, the AI bill - one word each), then a to-do list in
 * plain Turkish, and only then, folded, the evidence. The first version led
 * with tables and codes, and its owner said, fairly, that looking at it told
 * him very little.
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
    <div className="mx-auto max-w-[1080px] px-5 py-10 sm:px-8">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-[13px] font-medium text-text-on-paper-muted">Mevzudar · operasyon</p>
          <h1 className="display mt-1 text-[32px] text-text-on-paper">Arıza paneli</h1>
        </div>
        <p className="text-[13px] text-text-on-paper-muted">
          {snapshot ? `Son okuma ${clock(snapshot.takenAt)}` : loading ? 'Okunuyor…' : '—'}
          {' · '}
          <button type="button" onClick={() => void load()} className="underline underline-offset-4 hover:text-text-on-paper">
            Yenile
          </button>
        </p>
      </header>

      {error && (
        <div className="mt-6 rounded-card border border-seal-500/30 bg-seal-500/[0.06] p-5">
          <p className="text-[14.5px] leading-[1.6] text-text-on-paper">{error}</p>
          <p className="mt-1 text-[13px] text-text-on-paper-muted">API adresi: {apiBase || '—'}</p>
          <button
            type="button"
            onClick={forget}
            className="mt-3 rounded-full border border-black/15 px-4 py-2 text-[13px] text-text-on-paper transition-colors duration-200 hover:bg-black/[0.04]"
          >
            Anahtarı ve adresi yeniden gir
          </button>
        </div>
      )}

      {snapshot && <Board snapshot={snapshot} now={now} />}
    </div>
  );
}

/**
 * The page in reading order. A snapshot from an older API has no `system`; it
 * gets a plain sentence rather than a page drawn from half the facts.
 */
function Board({ snapshot, now }: { snapshot: OperationsSnapshot; now: Date }) {
  if (!snapshot.system) {
    return (
      <p className="mt-8 rounded-card border border-black/8 bg-white p-5 text-[14.5px] text-text-on-paper">
        API bu panelin eski bir sürümü; yenisi yüklenince her şey burada görünecek.
      </p>
    );
  }
  const problems = problemsFrom(snapshot, now);
  return (
    <>
      <Verdict snapshot={snapshot} problems={problems} now={now} />
      <HealthGrid tiles={healthFrom(snapshot, problems, now)} />
      <TodoList problems={problems} snapshot={snapshot} now={now} />
      <Details snapshot={snapshot} now={now} />
    </>
  );
}

const VERDICT_STYLE = {
  good: { bar: 'bg-verdict-500', mark: '✓', markTone: 'bg-verdict-500 text-white' },
  warn: { bar: 'bg-brass-400', mark: '!', markTone: 'bg-brass-400 text-ink-900' },
  bad: { bar: 'bg-seal-500', mark: '!', markTone: 'bg-seal-500 text-white' },
} as const;

function Verdict({ snapshot, problems, now }: { snapshot: OperationsSnapshot; problems: Problem[]; now: Date }) {
  const { tone, sentence } = verdictFrom(problems);
  const style = VERDICT_STYLE[tone];
  return (
    <section className="relative mt-6 overflow-hidden rounded-card border border-black/8 bg-white">
      <span aria-hidden className={`absolute inset-y-0 left-0 w-1.5 ${style.bar}`} />
      <div className="flex items-start gap-4 p-6 pl-7">
        <span aria-hidden className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[16px] font-bold ${style.markTone}`}>
          {style.mark}
        </span>
        <div>
          <p className="display text-[24px] leading-tight text-text-on-paper">{sentence}</p>
          <p className="mt-1.5 text-[14px] text-text-on-paper-muted">
            Son tarama {ago(snapshot.totals.lastAttemptAt, now)}, son belge {ago(snapshot.totals.lastDocumentAt, now)} geldi.
          </p>
        </div>
      </div>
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
      <h1 className="display text-[28px] text-text-on-paper">Arıza paneli</h1>
      <p className="mt-2 text-[14px] leading-[1.7] text-text-on-paper-muted">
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
        <label className="block text-[13px] text-text-on-paper-muted">
          API adresi
          <input
            value={api}
            onChange={(event) => setTyped(event.target.value)}
            placeholder="https://api.mevzudar.com"
            className="mt-1 w-full rounded-xl border border-black/15 bg-white px-4 py-3 text-[14px] text-text-on-paper"
          />
        </label>
        <label className="block text-[13px] text-text-on-paper-muted">
          Operatör anahtarı
          <input
            type="password"
            value={value}
            onChange={(event) => setValue(event.target.value)}
            className="mt-1 w-full rounded-xl border border-black/15 bg-white px-4 py-3 text-[14px] text-text-on-paper"
          />
        </label>
        <button
          type="submit"
          className="w-full rounded-full bg-ink-900 px-5 py-3 text-[14.5px] font-semibold text-text-on-ink transition-colors duration-200 hover:bg-ink-800"
        >
          Aç
        </button>
      </form>
    </div>
  );
}
