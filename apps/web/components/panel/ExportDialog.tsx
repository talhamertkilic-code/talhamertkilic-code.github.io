'use client';

import { useCallback } from 'react';
import { Dialog } from '@/components/ui/Dialog';
import { articleBlocks, type ArticleOptions, type ArticleSource, type ExportLanguage } from '@/lib/export/article';
import { ExportPanel } from './ExportPanel';

/** One approved text, out to the firm's website. */
export function ExportDialog({
  turkish,
  english,
  accent,
  onClose,
}: {
  turkish: ArticleSource;
  english: ArticleSource | null;
  accent: string | null;
  onClose: () => void;
}) {
  const sourceFor = useCallback(
    (language: ExportLanguage) => (language === 'en' && english ? english : turkish),
    [english, turkish],
  );
  const build = useCallback(
    (options: ArticleOptions) => articleBlocks(sourceFor(options.language), options),
    [sourceFor],
  );

  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      eyebrow="Onaylanan metin"
      title="Web sitesi için dışa aktar"
      description="Sitenizin editörüne yapıştırın ya da dosya olarak indirin; yayımlamadan önce orada düzenleyebilirsiniz."
    >
      <ExportPanel
        build={build}
        titleFor={(language) => sourceFor(language).subject}
        languages={english ? ['tr', 'en'] : ['tr']}
        accent={accent}
      />
    </Dialog>
  );
}
