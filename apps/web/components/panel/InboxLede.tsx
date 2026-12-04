'use client';

import { useRelevance } from './RelevanceContext';

/** The inbox header's count: what waits in front, and how much the firm's rules moved aside. */
export function InboxLede() {
  const { waiting, lowWaiting } = useRelevance();
  const main = waiting > 0 ? `${waiting} yayın incelemenizi bekliyor` : 'İncelenmemiş yayın yok';
  return <>{lowWaiting > 0 ? `${main} · ${lowWaiting} düşük öncelikte` : main}</>;
}
