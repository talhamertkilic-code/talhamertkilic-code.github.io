'use client';

import { CONTACT } from '@/lib/product';
import { usePanel } from './PanelContext';

/**
 * A source only this firm follows - a bar association, a sector regulator the
 * catalogue does not carry. Partner's, because each one is a new adapter and a
 * new institution to be polite to, agreed case by case.
 */
export function CustomSourceCard() {
  const panel = usePanel();
  const open = panel.allows('custom_source');

  return (
    <section className="flex flex-wrap items-center gap-4 rounded-card border border-dashed border-black/15 bg-paper-50 px-5 py-5">
      <div className="min-w-0 flex-1 basis-[300px]">
        <p className="text-[14.5px] text-text-on-paper">
          Büronuza özel kaynak
          {!open && (
            <span className="cite ml-2 rounded-full border border-black/15 px-2 py-0.5 text-[10.5px] text-text-on-paper-muted">
              Partner
            </span>
          )}
        </p>
        <p className="mt-1 text-[12.5px] leading-[1.6] text-text-on-paper-muted">
          Katalogda olmayan bir kurumu yalnızca sizin için izleriz. Her yeni kaynak, kurumun sitesine aynı
          nezaket kurallarıyla bağlanır.
        </p>
      </div>
      {open ? (
        <a
          href={`mailto:${CONTACT.email}?subject=${encodeURIComponent('Özel kaynak talebi')}`}
          className="shrink-0 rounded-full bg-ink-900 px-4 py-2.5 text-[13px] font-semibold text-text-on-ink"
        >
          Kaynak talep et
        </a>
      ) : (
        <button
          type="button"
          onClick={() => panel.openUpgrade('custom_source')}
          className="shrink-0 rounded-full border border-black/15 px-4 py-2.5 text-[13px] text-text-on-paper transition-colors hover:border-black/30 hover:bg-black/[0.03]"
        >
          Kaynak ekle
        </button>
      )}
    </section>
  );
}
