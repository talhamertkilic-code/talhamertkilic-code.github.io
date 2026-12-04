'use client';

import { useState } from 'react';
import { CURRENT_USER } from '@/lib/panel-data';
import { subjectLabelTr, type RelevanceRule } from '@/lib/relevance';
import { useRelevance } from './RelevanceContext';

/**
 * The rules a firm accepted, and the suggestions it said no to - each one
 * reversible from here. Switching a rule off puts what it held back in front
 * of the lawyers again, and the rule is not suggested a second time.
 */

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long' });
}

export function RelevanceRules() {
  const relevance = useRelevance();
  const [note, setNote] = useState<string | null>(null);
  const canDecide = CURRENT_USER.role !== 'assistant';
  const active = relevance.rules.filter((r) => r.state === 'active');
  const declined = relevance.rules.filter((r) => r.state === 'declined');

  function toggle(rule: RelevanceRule) {
    const next = rule.state === 'active' ? 'declined' : 'active';
    const { moved } = relevance.setRuleState(rule.id, next);
    const label = subjectLabelTr(rule);
    setNote(
      next === 'active'
        ? `“${label}” kuralı açıldı${moved > 0 ? `; ${moved} yayın düşük önceliğe alındı` : ''}.`
        : `“${label}” kuralı kapatıldı${moved > 0 ? `; ${moved} yayın yeniden öne çıktı` : ''}.`,
    );
  }

  return (
    <section id="oncelik" className="scroll-mt-24 rounded-card border border-black/8 bg-paper-50 p-6">
      <h2 className="display text-[18px] text-text-on-paper">Öncelik kuralları</h2>
      <p className="mt-1.5 max-w-[60ch] text-[13.5px] leading-[1.65] text-text-on-paper-muted">
        “İlgilendirmiyor” dediğiniz yayınlardan kutunuz öneri çıkarır; kural yalnızca onayınızla oluşur. Geri plana
        alınanlar kutunuzda kalır, bildirimde sayılmaz. Kritik yayınlar hiçbir zaman geri plana alınmaz.
      </p>

      {note && (
        <p role="status" className="mt-4 rounded-xl border border-verdict-500/25 bg-verdict-500/[0.05] px-4 py-2.5 text-[13px] text-text-on-paper">
          {note}
        </p>
      )}

      {active.length === 0 && declined.length === 0 ? (
        <p className="mt-5 rounded-xl bg-black/[0.03] px-4 py-3 text-[13px] leading-[1.6] text-text-on-paper-muted">
          Henüz kural yok. Kutunuz önce birkaç kararınızı görmeli.
        </p>
      ) : (
        <ul className="mt-5 divide-y divide-black/6">
          {[...active, ...declined].map((rule) => {
            const held = relevance.heldBy(rule.id);
            return (
              <li key={rule.id} className="flex flex-wrap items-center gap-4 py-3.5 first:pt-0">
                <div className="min-w-0 flex-1 basis-[240px]">
                  <p className="text-[14px] text-text-on-paper">
                    <span className="cite mr-2 text-text-on-paper-muted">{rule.kind === 'topic' ? 'Konu' : 'Kaynak'}</span>
                    {subjectLabelTr(rule)}
                  </p>
                  <p className="mt-0.5 text-[12.5px] leading-[1.6] text-text-on-paper-muted">
                    {rule.state === 'active'
                      ? `${held > 0 ? `${held} bekleyen yayını geri planda tutuyor` : 'Şu an geri planda bekleyen yayın yok'} · ${formatDate(rule.decidedAt)}`
                      : `Sormamamızı istediniz · ${formatDate(rule.decidedAt)}`}
                  </p>
                </div>
                {canDecide ? (
                  <button
                    type="button"
                    onClick={() => toggle(rule)}
                    aria-pressed={rule.state === 'active'}
                    className={`shrink-0 rounded-full px-4 py-2 text-[13px] transition-colors duration-200 ${
                      rule.state === 'active'
                        ? 'border border-black/15 text-text-on-paper-muted hover:border-seal-500/40 hover:text-seal-600'
                        : 'border border-black/15 text-text-on-paper hover:border-black/30 hover:bg-black/[0.03]'
                    }`}
                  >
                    {rule.state === 'active' ? 'Kapat' : 'Uygula'}
                  </button>
                ) : (
                  <span className="cite shrink-0 rounded-full bg-black/[0.05] px-2.5 py-1 text-text-on-paper-muted">
                    {rule.state === 'active' ? 'Açık' : 'Kapalı'}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
