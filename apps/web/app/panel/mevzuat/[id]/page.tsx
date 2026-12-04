import { notFound } from 'next/navigation';
import { Shell } from '@/components/panel/Shell';
import { ReviewChange } from '@/components/panel/ReviewChange';
import { CHANGES } from '@/lib/panel-data';

export function generateStaticParams() {
  return CHANGES.map((change) => ({ id: change.id }));
}

export default async function ChangePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const change = CHANGES.find((c) => c.id === id);
  if (!change) notFound();

  return (
    <Shell title="Yayın incelemesi" lede={`${change.sourceNameTr} · ${change.officialRef}`}>
      <ReviewChange change={change} />
    </Shell>
  );
}
