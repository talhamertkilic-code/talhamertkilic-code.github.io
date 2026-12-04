'use client';

import { useCallback } from 'react';
import { Dialog } from '@/components/ui/Dialog';
import { articleBlocks, type ArticleOptions, type ArticleSource, type ExportLanguage } from '@/lib/export/article';
import { ExportPanel } from './ExportPanel';

/** One approved text, out to the firm's website - in Turkish, and in English or German where there is one. */
export function ExportDialog({
  turkish,
  translations,
  accent,
  onClose,
}: {
  turkish: ArticleSource;
  translations: Partial<Record<'en' | 'de', ArticleSource | null>>;
  accent: string | null;
  onClose: () => void;
}) {
  const sourceFor = useCallback(
    (language: ExportLanguage) => (language === 'tr' ? turkish : (translations[language] ?? turkish)),
    [translations, turkish],
  );
  const languages: ExportLanguage[] = [
    'tr',
    ...(['en', 'de'] as const).filter((language) => translations[language]),
  ];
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
        languages={languages}
        accent={accent}
      />
    </Dialog>
  );
}
