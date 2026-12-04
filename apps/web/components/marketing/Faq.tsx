'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Section, SectionHead } from './Section';
import { Rich } from './Rich';
import { Reveal } from '@/components/ui/Reveal';

/**
 * The questions a careful buyer actually asks.
 *
 * Including the two most sites leave out - what happens when the AI is wrong,
 * and who is the data controller - because a lawyer will ask them in the first
 * meeting anyway, and answering them here is worth more than another feature.
 *
 * Native <details> would be less code. It is not used because the animated
 * height and the rotation of the marker are the part that makes this section
 * feel built rather than assembled.
 *
 * The questions arrive already resolved: this is a client component, and the
 * dictionary it would otherwise import carries all three languages.
 */

export interface FaqText {
  eyebrow: string;
  title: string;
  lede: string;
  items: readonly { q: string; a: string }[];
  /** The longer answers, for the reader whose question needs a whole page. */
  guides?: readonly { href: string; label: string }[];
}

export function Faq({ text }: { text: FaqText }) {
  const [open, setOpen] = useState<number | null>(0);

  return (
    <Section id="sss" tone="ink" className="border-t border-white/6">
      <div className="grid grid-cols-1 gap-14 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] lg:gap-20">
        <div className="lg:sticky lg:top-28 lg:self-start">
          <SectionHead
            index={9}
            eyebrow={text.eyebrow}
            title={<Rich text={text.title} />}
            lede={text.lede}
          />

          {text.guides && text.guides.length > 0 && (
            <div className="mt-8">
              <p className="eyebrow mb-3 text-text-on-ink-muted">Uzun cevaplar</p>
              <ul className="space-y-2 text-[14px]">
                {text.guides.map((guide) => (
                  <li key={guide.href}>
                    <Link
                      href={guide.href}
                      className="text-text-on-ink-muted underline underline-offset-4 transition-colors duration-300 hover:text-text-on-ink"
                    >
                      {guide.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        <div className="divide-y divide-white/8 border-y border-white/8">
          {text.items.map((item, i) => {
            const isOpen = open === i;
            return (
              <Reveal key={item.q} delay={i * 50}>
                <div>
                  <button
                    type="button"
                    onClick={() => setOpen(isOpen ? null : i)}
                    aria-expanded={isOpen}
                    className="group flex w-full items-start gap-5 py-5 text-left"
                  >
                    <span className="rail-number mt-1.5 shrink-0 text-seal-500/60">
                      {String(i + 1).padStart(2, '0')}
                    </span>
                    <span
                      className={`flex-1 text-[16px] leading-[1.45] transition-colors duration-300 ${
                        isOpen ? 'text-text-on-ink' : 'text-text-on-ink-muted group-hover:text-text-on-ink'
                      }`}
                    >
                      {item.q}
                    </span>
                    <span
                      aria-hidden
                      className={`mt-1 flex h-5 w-5 shrink-0 items-center justify-center transition-transform duration-500 ${
                        isOpen ? 'rotate-45 text-seal-400' : 'text-text-on-ink-muted'
                      }`}
                    >
                      <svg width="13" height="13" viewBox="0 0 13 13" fill="none">
                        <path d="M6.5 1v11M1 6.5h11" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
                      </svg>
                    </span>
                  </button>

                  <div
                    className={`grid transition-[grid-template-rows,opacity] duration-500 ease-[cubic-bezier(0.16,1,0.3,1)] ${
                      isOpen ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'
                    }`}
                  >
                    <div className="overflow-hidden">
                      <p className="pb-6 pl-[52px] pr-8 text-[14.5px] leading-[1.75] text-text-on-ink-muted">
                        {item.a}
                      </p>
                    </div>
                  </div>
                </div>
              </Reveal>
            );
          })}
        </div>
      </div>
    </Section>
  );
}
