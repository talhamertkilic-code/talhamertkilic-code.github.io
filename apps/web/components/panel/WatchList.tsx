'use client';

import Link from 'next/link';
import { useState } from 'react';
import { lawLabelTr, searchLaws } from '@/lib/laws';
import { CHANGES, formatDateTr } from '@/lib/panel-data';
import { useInbox } from './InboxContext';

/**
 * The laws the firm follows, and what touched each of them.
 *
 * The screen a solo litigator opens first: "tell me when 6100 or 2004
 * changes" is the whole of what they want from a legislation service, and the
 * product answers it for every instrument it reads - including one whose
 * subject the firm's own rules have moved aside.
 */

/** One click for the laws a practice usually starts with. */
const STARTER_SETS: { labelTr: string; laws: number[] }[] = [
  { labelTr: 'Dava ve icra', laws: [6100, 2004, 492, 1136, 6325] },
  { labelTr: 'Ticaret ve borçlar', laws: [6102, 6098] },
  { labelTr: 'Veri koruma', laws: [6698, 5651] },
  { labelTr: 'Finans ve ödeme', laws: [6493, 5411, 5549, 6362] },
  { labelTr: 'İş hukuku', laws: [4857, 5510, 7036] },
  { labelTr: 'Vergi', laws: [213, 193, 5520, 3065] },
];

export function WatchList() {
  const inbox = useInbox();
  const [query, setQuery] = useState('');
  const [note, setNote] = useState<string | null>(null);

  const typed = query.trim();
  const typedNumber = /^\d{1,4}$/.test(typed) ? Number(typed) : null;
  const matches = searchLaws(typed).filter((l) => !inbox.watched.includes(l.number));
  const offerNumber =
    typedNumber !== null && typedNumber > 0 && !inbox.watched.includes(typedNumber) && !matches.some((m) => m.number === typedNumber);

  function add(law: number) {
    const { moved } = inbox.watch(law);
    setQuery('');
    setNote(
      `${lawLabelTr(law)} takip listenizde.` + (moved > 0 ? ` ${moved} yayın düşük öncelikten çıktı.` : ''),
    );
  }

  function addSet(laws: number[]) {
    let moved = 0;
    const added = laws.filter((l) => !inbox.watched.includes(l));
    for (const law of added) moved += inbox.watch(law).moved;
    setNote(added.length === 0 ? 'Bunlar zaten listenizde.' : `${added.length} kanun eklendi.` + (moved > 0 ? ` ${moved} yayın öne çıktı.` : ''));
  }

  return (
    <div className="mx-auto max-w-[920px] space-y-5">
      <section className="rounded-card border border-black/8 bg-paper-50 p-6">
        <p className="max-w-[62ch] text-[13.5px] leading-[1.65] text-text-on-paper-muted">
          Takip ettiğiniz bir kanuna atıf yapan ya da onu değiştiren her yayın işaretlenir ve öne çıkar; öncelik kurallarınız
          onu geri plana almaz.
        </p>
        {/*
          Said here because this is where somebody decides to follow a law, and
          "what does following it get me?" is the question they are asking. The
          address is the condition: identity is a username, so a firm that never
          filled in a notification address gets nothing, and finding that out
          from silence would be the worst way to find it out.
        */}
        <p className="mt-2 max-w-[62ch] text-[13px] leading-[1.65] text-text-on-paper-muted">
          Bir kanunun <strong className="font-medium text-text-on-paper">yürürlükteki metni değişirse</strong> yayın
          beklemeden e-posta göndeririz. İleti kanunun adını, tarihi ve metnin bağlantısını taşır; neyin değiştiğini
          söylemez — onu siz okursunuz.{' '}
          <Link href="/panel/hesap#bildirimler" className="text-text-on-paper underline underline-offset-4">
            Bildirim adresiniz
          </Link>{' '}
          boşsa gönderilmez.
        </p>

        <div className="relative mt-4">
          <label className="block">
            <span className="sr-only">Kanun ekle</span>
            <input
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setNote(null);
              }}
              onKeyDown={(e) => {
                if (e.key !== 'Enter') return;
                const first = matches[0];
                if (first) add(first.number);
                else if (offerNumber && typedNumber) add(typedNumber);
              }}
              placeholder="Kanun adı ya da numarası: 6698, Türk Ticaret Kanunu…"
              className="w-full rounded-xl border border-black/10 bg-white px-4 py-3 text-[14px] text-text-on-paper placeholder:text-text-on-paper-muted/70 focus:border-seal-500/40 focus:outline-none"
            />
          </label>
          {(matches.length > 0 || offerNumber) && (
            <ul className="mt-2 divide-y divide-black/6 overflow-hidden rounded-xl border border-black/10 bg-white">
              {matches.map((law) => (
                <li key={law.number}>
                  <button
                    type="button"
                    onClick={() => add(law.number)}
                    className="flex w-full items-baseline gap-3 px-4 py-2.5 text-left text-[13.5px] hover:bg-black/[0.03]"
                  >
                    <span className="cite shrink-0 text-text-on-paper-muted">{law.number}</span>
                    <span className="text-text-on-paper">{law.nameTr}</span>
                  </button>
                </li>
              ))}
              {offerNumber && typedNumber && (
                <li>
                  <button
                    type="button"
                    onClick={() => add(typedNumber)}
                    className="w-full px-4 py-2.5 text-left text-[13.5px] text-text-on-paper hover:bg-black/[0.03]"
                  >
                    {typedNumber} sayılı Kanun’u ekle
                  </button>
                </li>
              )}
            </ul>
          )}
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <span className="text-[12.5px] text-text-on-paper-muted">Hızlı ekle:</span>
          {STARTER_SETS.map((set) => (
            <button
              key={set.labelTr}
              type="button"
              onClick={() => addSet(set.laws)}
              title={set.laws.map(lawLabelTr).join('\n')}
              className="rounded-full border border-black/12 px-3 py-1.5 text-[12.5px] text-text-on-paper transition-colors hover:border-black/25 hover:bg-black/[0.03]"
            >
              {set.labelTr}
            </button>
          ))}
        </div>

        {note && (
          <p role="status" className="mt-4 rounded-xl border border-verdict-500/25 bg-verdict-500/[0.05] px-4 py-2.5 text-[13px] text-text-on-paper">
            {note}
          </p>
        )}
      </section>

      {inbox.watched.length === 0 ? (
        <div className="rounded-card border border-dashed border-black/12 bg-paper-50 px-6 py-14 text-center">
          <p className="display text-[19px] text-text-on-paper">Henüz kanun takip etmiyorsunuz</p>
          <p className="mx-auto mt-2 max-w-[46ch] text-[13.5px] leading-[1.7] text-text-on-paper-muted">
            Çalıştığınız alanın temel kanunlarını ekleyin; yukarıdaki hızlı ekleme bir başlangıç.
          </p>
        </div>
      ) : (
        <ul className="space-y-3">
          {inbox.watched.map((law) => {
            const hits = CHANGES.filter((c) => c.lawRefs.some((r) => r.number === law));
            return (
              <li key={law} className="rounded-card border border-black/8 bg-paper-50 p-5">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-[15px] font-semibold leading-[1.4] text-text-on-paper">{lawLabelTr(law)}</p>
                    <p className="cite mt-1 text-text-on-paper-muted">
                      {hits.length === 0 ? 'son 30 günde yayın yok' : `son 30 günde ${hits.length} yayın`}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      inbox.unwatch(law);
                      setNote(`${lawLabelTr(law)} listeden çıkarıldı.`);
                    }}
                    className="shrink-0 rounded-full border border-black/12 px-3.5 py-1.5 text-[12.5px] text-text-on-paper-muted transition-colors hover:border-seal-500/40 hover:text-seal-600"
                  >
                    Takipten çıkar
                  </button>
                </div>
                {hits.length > 0 && (
                  <ul className="mt-3 space-y-1.5 border-t border-black/6 pt-3">
                    {hits.map((change) => {
                      const relation = change.lawRefs.find((r) => r.number === law)?.relation;
                      return (
                        <li key={change.id} className="flex flex-wrap items-baseline gap-x-2 text-[13px]">
                          <span
                            className={`cite shrink-0 rounded-full px-2 py-0.5 ${
                              relation === 'amends' ? 'bg-seal-500/10 text-seal-600' : 'bg-black/[0.05] text-text-on-paper-muted'
                            }`}
                          >
                            {relation === 'amends' ? 'değiştiriyor' : 'atıf yapıyor'}
                          </span>
                          <Link href={`/panel/mevzuat/${change.id}`} className="min-w-0 text-text-on-paper underline-offset-4 hover:underline">
                            {change.flash.subjectTr}
                          </Link>
                          <span className="cite text-text-on-paper-muted">
                            {change.sourceNameTr} · {formatDateTr(change.publishedAt)}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
