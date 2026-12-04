'use client';

import { useEffect, useMemo, useRef } from 'react';
import type { Citation } from '@/lib/panel-data';

/**
 * The regulation as published, with the passages a summary leaned on marked.
 *
 * This is the component the product's credibility rests on. A lawyer will not
 * put their name on a summary they cannot check, and "kaynağa bak" is only an
 * answer if the source is one click away with the relevant sentence already
 * found. So the full text is here, always, and every cited passage is marked in
 * place - hovering a citation in the summary lights it up here.
 *
 * The text is rendered from offsets rather than by string replacement: a quote
 * that appears twice in a regulation (and in an amending instrument they often
 * do) would otherwise mark the wrong one.
 */
export function SourceText({
  text,
  citations,
  activeQuote,
  onHoverCitation,
}: {
  text: string;
  citations: readonly Citation[];
  activeQuote: string | null;
  onHoverCitation?: (quote: string | null) => void;
}) {
  const activeRef = useRef<HTMLElement>(null);

  /** The text split into plain runs and cited runs, in document order. */
  const segments = useMemo(() => {
    const marks = [...citations]
      .filter((c) => c.startOffset >= 0 && c.endOffset > c.startOffset)
      .sort((a, b) => a.startOffset - b.startOffset);

    const out: { text: string; citation: Citation | null }[] = [];
    let cursor = 0;

    for (const mark of marks) {
      // Overlapping marks would double-render the overlap; the later one loses.
      if (mark.startOffset < cursor) continue;
      if (mark.startOffset > cursor) {
        out.push({ text: text.slice(cursor, mark.startOffset), citation: null });
      }
      out.push({ text: text.slice(mark.startOffset, mark.endOffset), citation: mark });
      cursor = mark.endOffset;
    }
    if (cursor < text.length) out.push({ text: text.slice(cursor), citation: null });
    return out;
  }, [text, citations]);

  // Bring the lit passage into view when the lawyer points at a citation.
  useEffect(() => {
    if (activeQuote && activeRef.current) {
      activeRef.current.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
  }, [activeQuote]);

  return (
    <div className="max-h-[560px] overflow-y-auto rounded-xl border border-black/8 bg-white p-5">
      <p className="whitespace-pre-wrap text-[14px] leading-[1.85] text-text-on-paper">
        {segments.map((segment, i) => {
          if (!segment.citation) return <span key={i}>{segment.text}</span>;
          const lit = activeQuote === segment.citation.quote;
          return (
            <mark
              key={i}
              ref={lit ? activeRef : undefined}
              onMouseEnter={() => onHoverCitation?.(segment.citation!.quote)}
              onMouseLeave={() => onHoverCitation?.(null)}
              className={`rounded-[3px] px-0.5 transition-colors duration-300 ${
                lit
                  ? 'bg-seal-500/28 text-text-on-paper shadow-[0_0_0_2px_rgba(213,27,47,0.25)]'
                  : 'bg-brass-400/22 text-text-on-paper'
              }`}
            >
              {segment.text}
            </mark>
          );
        })}
      </p>
    </div>
  );
}
