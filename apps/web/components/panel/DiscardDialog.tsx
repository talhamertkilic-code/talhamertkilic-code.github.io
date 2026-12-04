'use client';

import { useState } from 'react';
import { Dialog, DialogButton } from '@/components/ui/Dialog';
import { DISCARD_REASONS, type DiscardReasonKey } from '@/lib/relevance';

/**
 * "İlgilendirmiyor", with a reason from a short list.
 *
 * One click and a word, because a lawyer closes a dozen of these a week and a
 * form they have to write in is a form they stop filling. The list is what lets
 * the inbox learn: "not our subject" and "the summary was wrong" need different
 * fixes, and only the first may ever move anything aside - and even then only
 * when a lawyer accepts the suggestion.
 */
export function DiscardDialog({
  onClose,
  onDiscard,
}: {
  onClose: () => void;
  onDiscard: (reason: DiscardReasonKey, note: string) => void;
}) {
  const [reason, setReason] = useState<DiscardReasonKey | null>(null);
  const [note, setNote] = useState('');
  const needsNote = reason === 'diger';
  const ready = reason !== null && (!needsNote || note.trim().length >= 3);

  return (
    <Dialog
      open
      onClose={onClose}
      size="md"
      eyebrow="İlgilendirmiyor"
      title="Neden?"
      description="Kutunuz buna göre öğrenir. Onayınız olmadan hiçbir yayın geri plana alınmaz."
      footer={
        <>
          <DialogButton variant="quiet" onClick={onClose}>
            Vazgeç
          </DialogButton>
          <DialogButton variant="primary" disabled={!ready} onClick={() => reason && onDiscard(reason, note.trim())}>
            Yayını kapat
          </DialogButton>
        </>
      }
    >
      <fieldset>
        <legend className="sr-only">Neden</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {DISCARD_REASONS.map((r) => {
            const chosen = reason === r.key;
            return (
              <label
                key={r.key}
                className={`flex cursor-pointer items-start gap-3 rounded-xl border px-3.5 py-3 transition-colors duration-200 ${
                  chosen ? 'border-seal-500/50 bg-seal-500/[0.05]' : 'border-black/10 bg-white hover:border-black/25'
                }`}
              >
                <input
                  type="radio"
                  name="neden"
                  value={r.key}
                  checked={chosen}
                  onChange={() => setReason(r.key)}
                  className="mt-1 h-4 w-4 shrink-0 accent-[#d51b2f]"
                />
                <span className="min-w-0">
                  <span className="block text-[13.5px] font-semibold leading-[1.35] text-text-on-paper">{r.labelTr}</span>
                  <span className="mt-0.5 block text-[12px] leading-[1.5] text-text-on-paper-muted">{r.hintTr}</span>
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>

      <label className="mt-4 block">
        <span className="text-[12.5px] text-text-on-paper-muted">{needsNote ? 'Not' : 'Not (isteğe bağlı)'}</span>
        <textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          rows={2}
          maxLength={2000}
          placeholder={reason === 'ozet_hatali' ? 'Örneğin: yürürlük tarihi yanlış.' : ''}
          className="mt-1 w-full resize-y rounded-xl border border-black/10 bg-white px-3.5 py-2.5 text-[13.5px] text-text-on-paper placeholder:text-text-on-paper-muted/60 focus:border-seal-500/40 focus:outline-none"
        />
      </label>
    </Dialog>
  );
}
