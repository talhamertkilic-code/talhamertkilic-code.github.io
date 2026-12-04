import { notFound } from 'next/navigation';
import { Shell } from '@/components/panel/Shell';
import { DraftDetail } from '@/components/panel/DraftDetail';
import { DRAFTS } from '@/lib/panel-data';

export function generateStaticParams() {
  return DRAFTS.map((draft) => ({ id: draft.id }));
}

export default async function DraftPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const draft = DRAFTS.find((d) => d.id === id);
  if (!draft) notFound();

  return (
    <Shell title="Taslak incelemesi" lede={draft.officialRef}>
      <DraftDetail draft={draft} />
    </Shell>
  );
}
