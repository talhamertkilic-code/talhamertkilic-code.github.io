'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { compilationBlocks, type ArticleOptions, type ArticleSource, type ExportLanguage } from '@/lib/export/article';
import { articleFrom, translatedArticleFrom } from '@/lib/export/from-panel';
import { CHANGES, STAND_IN_NOW, formatDateTr, type PublishedChange } from '@/lib/panel-data';
import { istanbulDay, mondayOf, addDays, weekLabel } from '@/lib/weeks';
import { ExportPanel } from './ExportPanel';
import { useInbox, type Approval } from './InboxContext';
import { usePanel } from './PanelContext';

/**
 * The week's approved texts as one article.
 *
 * The weekly "legal update" page on a firm's website is usually assembled by
 * hand on Friday afternoon from things the firm already wrote that week. They
 * are all here already, approved and dated; this puts them in order under one
 * title and hands the article over the same way a single text is.
 */

interface Item {
  change: PublishedChange;
  approval: Approval;
}

export function WeeklyCompilation() {
  const inbox = useInbox();
  const approved = useMemo<Item[]>(
    () =>
      CHANGES.flatMap((change) => {
        const approval = inbox.approvalOf(change);
        return approval && inbox.statusOf(change) === 'approved' ? [{ change, approval }] : [];
      }),
    [inbox],
  );

  const thisWeek = mondayOf(istanbulDay(STAND_IN_NOW));
  const weeksWithWork = useMemo(
    () => [...new Set(approved.map((i) => mondayOf(istanbulDay(i.approval.at))))].sort(),
    [approved],
  );
  // The latest week with something approved; the current one when nothing is.
  const [monday, setMonday] = useState(() => weeksWithWork.at(-1) ?? thisWeek);

  const items = approved
    .filter((i) => mondayOf(istanbulDay(i.approval.at)) === monday)
    // Critical first, then in the order they were approved - the order a reader
    // would want them in, and the order the lawyer can change below.
    .sort((a, b) =>
      Number(b.change.urgency === 'critical') - Number(a.change.urgency === 'critical') || a.approval.at.localeCompare(b.approval.at),
    );

  return (
    <div className="mx-auto max-w-[1080px] space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={() => setMonday((m) => addDays(m, -7))}
          aria-label="Önceki hafta"
          className="flex h-9 w-9 items-center justify-center rounded-full border border-black/12 text-text-on-paper hover:border-black/25"
        >
          ‹
        </button>
        <p className="display min-w-[190px] text-center text-[18px] text-text-on-paper">{weekLabel(monday)}</p>
        <button
          type="button"
          onClick={() => setMonday((m) => addDays(m, 7))}
          disabled={monday >= thisWeek}
          aria-label="Sonraki hafta"
          className="flex h-9 w-9 items-center justify-center rounded-full border border-black/12 text-text-on-paper hover:border-black/25 disabled:opacity-30"
        >
          ›
        </button>
        {weeksWithWork.length > 0 && !weeksWithWork.includes(monday) && (
          <button
            type="button"
            onClick={() => setMonday(weeksWithWork.at(-1) ?? thisWeek)}
            className="text-[13px] text-text-on-paper-muted underline underline-offset-4 hover:text-text-on-paper"
          >
            Son onaylı haftaya git
          </button>
        )}
      </div>

      {items.length === 0 ? (
        <div className="rounded-card border border-dashed border-black/12 bg-paper-50 px-6 py-14 text-center">
          <p className="display text-[19px] text-text-on-paper">Bu hafta onaylanan yazı yok</p>
          <p className="mx-auto mt-2 max-w-[48ch] text-[13.5px] leading-[1.7] text-text-on-paper-muted">
            Onayladığınız her yazı onaylandığı haftanın derlemesine girer.
          </p>
        </div>
      ) : (
        // Keyed by week, so choosing another week starts from its own list.
        <WeekEditor key={monday} monday={monday} items={items} />
      )}
    </div>
  );
}

function WeekEditor({ monday, items }: { monday: string; items: Item[] }) {
  const panel = usePanel();
  const [order, setOrder] = useState(() => items.map((i) => i.change.id));
  const [left, setLeft] = useState<Set<string>>(() => new Set());
  const [title, setTitle] = useState(`Haftalık Mevzuat Bülteni · ${weekLabel(monday)}`);
  const [intro, setIntro] = useState('Bu hafta yayımlanan düzenlemelerden büromuzun öne çıkardıkları.');

  const byId = new Map(items.map((i) => [i.change.id, i]));
  const chosen = order.flatMap((id) => (left.has(id) ? [] : byId.get(id) ?? []));
  // A week goes out in a language only if every one of its texts has it:
  // half an English compilation is a Turkish one with English in it.
  const translatedWeek = (language: 'en' | 'de'): ArticleSource[] | null => {
    const texts = chosen.map((i) => translatedArticleFrom(i.change, i.approval.style, language));
    return chosen.length > 0 && texts.every((t) => t !== null) ? (texts as ArticleSource[]) : null;
  };
  const sources = { en: translatedWeek('en'), de: translatedWeek('de') };
  const languages: ExportLanguage[] = ['tr', ...(['en', 'de'] as const).filter((l) => sources[l] !== null)];

  const sourcesTr = chosen.map((i) => articleFrom(i.change, { subject: i.approval.subject, body: i.approval.body }));

  // Rebuilt on every render: a week is a handful of short texts.
  const titleFor = (language: ExportLanguage) =>
    language === 'en'
      ? `Weekly Regulatory Update · ${weekLabel(monday, 'en')}`
      : language === 'de'
        ? `Wöchentlicher Rechtsbrief · ${weekLabel(monday, 'de')}`
        : title;
  const INTRO = {
    en: 'This week’s regulatory changes selected by our firm.',
    de: 'Die von unserer Kanzlei ausgewählten Rechtsänderungen dieser Woche.',
  } as const;
  const build = (options: ArticleOptions) =>
    options.language === 'tr'
      ? compilationBlocks(title, intro, sourcesTr, options)
      : compilationBlocks(titleFor(options.language), INTRO[options.language], sources[options.language] ?? [], options);

  function move(id: string, by: -1 | 1) {
    setOrder((prev) => {
      const at = prev.indexOf(id);
      const to = at + by;
      if (at < 0 || to < 0 || to >= prev.length) return prev;
      const next = [...prev];
      [next[at], next[to]] = [next[to] as string, next[at] as string];
      return next;
    });
  }

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)] lg:items-start">
      <section className="rounded-card border border-black/8 bg-paper-50 p-5">
        <label className="block">
          <span className="text-[12.5px] text-text-on-paper-muted">Başlık</span>
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="mt-1 w-full rounded-xl border border-black/10 bg-white px-3.5 py-2.5 text-[14px] text-text-on-paper focus:border-seal-500/40 focus:outline-none"
          />
        </label>
        <label className="mt-3 block">
          <span className="text-[12.5px] text-text-on-paper-muted">Giriş</span>
          <textarea
            value={intro}
            onChange={(e) => setIntro(e.target.value)}
            rows={2}
            className="mt-1 w-full resize-y rounded-xl border border-black/10 bg-white px-3.5 py-2.5 text-[13.5px] text-text-on-paper focus:border-seal-500/40 focus:outline-none"
          />
        </label>

        <p className="eyebrow mt-5 text-text-on-paper-muted">Yazılar · {chosen.length}/{items.length}</p>
        <ol className="mt-2 space-y-2">
          {order.map((id, index) => {
            const item = byId.get(id);
            if (!item) return null;
            const included = !left.has(id);
            return (
              <li
                key={id}
                className={`flex items-start gap-3 rounded-xl border px-3.5 py-3 ${included ? 'border-black/10 bg-white' : 'border-dashed border-black/12 bg-transparent opacity-60'}`}
              >
                <input
                  type="checkbox"
                  checked={included}
                  aria-label={`Derlemeye kat: ${item.approval.subject}`}
                  onChange={(e) =>
                    setLeft((prev) => {
                      const next = new Set(prev);
                      if (e.target.checked) next.delete(id);
                      else next.add(id);
                      return next;
                    })
                  }
                  className="mt-1 h-4 w-4 shrink-0 accent-[#d51b2f]"
                />
                <div className="min-w-0 flex-1">
                  <p className="text-[13.5px] font-semibold leading-[1.4] text-text-on-paper">{item.approval.subject}</p>
                  <p className="cite mt-1 text-text-on-paper-muted">
                    {item.change.sourceNameTr} · {formatDateTr(item.change.publishedAt)}
                    {item.change.urgency === 'critical' ? ' · kritik' : ''}
                  </p>
                </div>
                <div className="flex shrink-0 flex-col">
                  <button type="button" onClick={() => move(id, -1)} disabled={index === 0} aria-label="Yukarı" className="px-1.5 text-text-on-paper-muted hover:text-text-on-paper disabled:opacity-25">
                    ▲
                  </button>
                  <button type="button" onClick={() => move(id, 1)} disabled={index === order.length - 1} aria-label="Aşağı" className="px-1.5 text-text-on-paper-muted hover:text-text-on-paper disabled:opacity-25">
                    ▼
                  </button>
                </div>
              </li>
            );
          })}
        </ol>

        {panel.allows('delivery') && (
          <p className="mt-5 text-[12.5px] leading-[1.6] text-text-on-paper-muted">
            Müvekkillerinize de haftada bir tek e-posta gitsin isterseniz:{' '}
            <Link href="/panel/ayarlar#muvekkil-epostalari" className="text-text-on-paper underline underline-offset-4">
              Ayarlar → Müvekkil e-postaları
            </Link>
          </p>
        )}
      </section>

      <section className="rounded-card border border-black/8 bg-paper-50 p-5">
        {chosen.length === 0 ? (
          <p className="text-[13.5px] text-text-on-paper-muted">Derlemeye en az bir yazı katın.</p>
        ) : (
          <ExportPanel build={build} titleFor={titleFor} languages={languages} accent={panel.delivery.brandColor} />
        )}
      </section>
    </div>
  );
}
