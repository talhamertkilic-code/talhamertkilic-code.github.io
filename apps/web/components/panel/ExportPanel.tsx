'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { fileNameFor, type ArticleOptions, type Block, type ExportLanguage } from '@/lib/export/article';
import { toDocx } from '@/lib/export/docx';
import { safeUrl, toHtml, toHtmlDocument, toPlainText } from '@/lib/export/html';
import { toMarkdown } from '@/lib/export/markdown';
import { isEmpty } from '@/lib/letterhead';
import { useLetterhead } from './useLetterhead';

/**
 * The approved text, handed over in the shape the firm's website takes.
 *
 * Nothing is published from here and nothing is sent anywhere: the article is
 * built in this browser, copied to the clipboard or saved as a file, and the
 * firm edits it on its own site the way it already does. The letterhead comes
 * from this browser too (Ayarlar → Antet).
 */

type Format = 'html' | 'md' | 'docx';

const FORMATS: { key: Format; label: string }[] = [
  { key: 'html', label: 'Web sitesi' },
  { key: 'md', label: 'Markdown' },
  { key: 'docx', label: 'Word' },
];

const HELP: Record<Format, string> = {
  html: 'Başlığı sitenizin başlık alanına, metni içerik alanına yapıştırın. Başlıklar, liste ve bağlantı korunur; yazı tipi ve renkler sitenizinki olur.',
  md: 'Hugo, Jekyll, Astro, Ghost ya da Notion gibi Markdown kabul eden sitelere.',
  docx: 'Antetinizle Word dosyası: sitenizi yöneten kişiye gönderin ya da PDF’e çevirin.',
};

function download(name: string, data: BlobPart, type: string): void {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

async function copy(html: string | null, text: string): Promise<boolean> {
  try {
    if (html && typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
      // Both flavours: a rich editor keeps the headings and the link, a plain
      // one gets clean text rather than tags.
      await navigator.clipboard.write([
        new ClipboardItem({
          'text/html': new Blob([html], { type: 'text/html' }),
          'text/plain': new Blob([text], { type: 'text/plain' }),
        }),
      ]);
      return true;
    }
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export function ExportPanel({
  build,
  titleFor,
  languages,
  accent,
}: {
  build: (options: ArticleOptions) => Block[];
  titleFor: (language: ExportLanguage) => string;
  languages: readonly ExportLanguage[];
  accent: string | null;
}) {
  const letterhead = useLetterhead();
  const hasLetterhead = !isEmpty(letterhead);
  const [format, setFormat] = useState<Format>('html');
  const [language, setLanguage] = useState<ExportLanguage>(languages[0] ?? 'tr');
  const [includeDates, setIncludeDates] = useState(true);
  const [includeSource, setIncludeSource] = useState(true);
  const [includeDisclaimer, setIncludeDisclaimer] = useState(true);
  const [includeSignature, setIncludeSignature] = useState(true);
  const [status, setStatus] = useState<string | null>(null);

  const signed = includeSignature && hasLetterhead;
  const blocks = useMemo(
    () => build({ language, includeDates, includeSource, includeDisclaimer, letterhead: signed ? letterhead : null }),
    [build, language, includeDates, includeSource, includeDisclaimer, signed, letterhead],
  );
  const title = titleFor(language);

  async function run(action: () => Promise<boolean> | boolean, done: string, failed: string) {
    setStatus((await action()) ? done : failed);
  }

  const options: { label: string; checked: boolean; set: (v: boolean) => void }[] = [
    { label: 'Önemli tarihler', checked: includeDates, set: setIncludeDates },
    { label: 'Kaynak bağlantısı', checked: includeSource, set: setIncludeSource },
    { label: 'Bilgilendirme notu', checked: includeDisclaimer, set: setIncludeDisclaimer },
  ];

  return (
    <div>
      <div className="flex flex-wrap items-center gap-3">
        <div role="tablist" aria-label="Biçim" className="flex gap-1 rounded-xl border border-black/8 bg-paper-100 p-1">
          {FORMATS.map((f) => (
            <button
              key={f.key}
              type="button"
              role="tab"
              aria-selected={format === f.key}
              onClick={() => {
                setFormat(f.key);
                setStatus(null);
              }}
              className={`rounded-lg px-3 py-1.5 text-[13px] transition-colors ${
                format === f.key ? 'bg-ink-900 text-text-on-ink' : 'text-text-on-paper-muted hover:text-text-on-paper'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
        {languages.length > 1 && (
          <div role="radiogroup" aria-label="Dil" className="flex gap-1 rounded-xl border border-black/8 bg-paper-100 p-1">
            {languages.map((l) => (
              <button
                key={l}
                type="button"
                role="radio"
                aria-checked={language === l}
                onClick={() => setLanguage(l)}
                className={`rounded-lg px-3 py-1.5 text-[13px] transition-colors ${
                  language === l ? 'bg-white text-text-on-paper shadow-sm' : 'text-text-on-paper-muted hover:text-text-on-paper'
                }`}
              >
                {l === 'tr' ? 'Türkçe' : l === 'en' ? 'English' : 'Deutsch'}
              </button>
            ))}
          </div>
        )}
      </div>

      <fieldset className="mt-4 flex flex-wrap gap-x-5 gap-y-2">
        <legend className="sr-only">İçerik</legend>
        {options.map((o) => (
          <label key={o.label} className="flex items-center gap-2 text-[13px] text-text-on-paper">
            <input type="checkbox" checked={o.checked} onChange={(e) => o.set(e.target.checked)} className="h-4 w-4 accent-[#d51b2f]" />
            {o.label}
          </label>
        ))}
        <label className={`flex items-center gap-2 text-[13px] ${hasLetterhead ? 'text-text-on-paper' : 'text-text-on-paper-muted'}`}>
          <input
            type="checkbox"
            checked={signed}
            disabled={!hasLetterhead}
            onChange={(e) => setIncludeSignature(e.target.checked)}
            className="h-4 w-4 accent-[#d51b2f]"
          />
          Büro adı ve imza
          {!hasLetterhead && (
            <Link href="/panel/ayarlar#antet" className="text-[12.5px] underline underline-offset-4 hover:text-text-on-paper">
              antet ekle
            </Link>
          )}
        </label>
      </fieldset>

      {/* What the article will say, as it will read. Rendered from the same blocks
          the writers use, so the preview cannot say something the file does not. */}
      <div className="mt-4 max-h-[340px] overflow-y-auto rounded-xl border border-black/8 bg-white px-5 py-4" lang={language}>
        {format === 'docx' && signed && (letterhead.logoDataUrl || letterhead.firmName) && (
          <div className="mb-4 border-b pb-2" style={{ borderColor: accent ?? '#1a1a1a' }}>
            {letterhead.logoDataUrl && (
              // A data URL from this browser: next/image has nothing to optimise.
              // eslint-disable-next-line @next/next/no-img-element
              <img src={letterhead.logoDataUrl} alt="" className="h-9 w-auto" />
            )}
            {letterhead.firmName && (
              <p className="mt-1 text-[11.5px]" style={{ color: accent ?? '#1a1a1a' }}>
                {letterhead.firmName}
              </p>
            )}
          </div>
        )}
        <BlocksPreview blocks={blocks} accent={format === 'docx' ? accent : null} />
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        {format === 'html' && (
          <>
            <ActionButton
              primary
              onClick={() =>
                run(
                  () => copy(toHtml(blocks, { includeTitle: false }), toPlainText(blocks, { includeTitle: false })),
                  'Metin kopyalandı. Sitenizin içerik alanına yapıştırın.',
                  'Kopyalanamadı: tarayıcı izin vermedi. Dosyayı indirin.',
                )
              }
            >
              Metni kopyala
            </ActionButton>
            <ActionButton onClick={() => run(() => copy(null, title), 'Başlık kopyalandı.', 'Kopyalanamadı.')}>
              Başlığı kopyala
            </ActionButton>
            <ActionButton
              onClick={() =>
                run(() => {
                  download(fileNameFor(title, 'html'), toHtmlDocument(blocks, language), 'text/html;charset=utf-8');
                  return true;
                }, 'HTML dosyası indirildi.', 'İndirilemedi.')
              }
            >
              .html indir
            </ActionButton>
          </>
        )}
        {format === 'md' && (
          <>
            <ActionButton primary onClick={() => run(() => copy(null, toMarkdown(blocks)), 'Markdown kopyalandı.', 'Kopyalanamadı.')}>
              Markdown’u kopyala
            </ActionButton>
            <ActionButton
              onClick={() =>
                run(() => {
                  download(fileNameFor(title, 'md'), toMarkdown(blocks), 'text/markdown;charset=utf-8');
                  return true;
                }, 'Markdown dosyası indirildi.', 'İndirilemedi.')
              }
            >
              .md indir
            </ActionButton>
          </>
        )}
        {format === 'docx' && (
          <ActionButton
            primary
            onClick={() =>
              run(() => {
                const bytes = toDocx(blocks, { accent: accent ?? '#1a1a1a', letterhead: signed ? letterhead : null });
                download(
                  fileNameFor(title, 'docx'),
                  bytes.slice().buffer,
                  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
                );
                return true;
              }, 'Word dosyası indirildi.', 'İndirilemedi.')
            }
          >
            Word dosyasını indir
          </ActionButton>
        )}
        {status && (
          <p role="status" className="text-[12.5px] text-text-on-paper-muted">
            {status}
          </p>
        )}
      </div>
      <p className="mt-2.5 text-[12px] leading-[1.6] text-text-on-paper-muted">{HELP[format]}</p>
    </div>
  );
}

function ActionButton({ children, onClick, primary }: { children: React.ReactNode; onClick: () => void; primary?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={
        primary
          ? 'rounded-full bg-ink-900 px-4 py-2.5 text-[13px] font-semibold text-text-on-ink transition-colors hover:bg-ink-800'
          : 'rounded-full border border-black/15 px-4 py-2.5 text-[13px] text-text-on-paper transition-colors hover:border-black/30 hover:bg-black/[0.03]'
      }
    >
      {children}
    </button>
  );
}

/** The blocks as the reader will see them. */
export function BlocksPreview({ blocks, accent }: { blocks: readonly Block[]; accent: string | null }) {
  return (
    <div className="space-y-2.5 text-[13.5px] leading-[1.65] text-text-on-paper">
      {blocks.map((block, i) => {
        switch (block.kind) {
          case 'title':
            return (
              <h3 key={i} className="display text-[20px] leading-[1.3]" style={accent ? { color: accent } : undefined}>
                {block.text}
              </h3>
            );
          case 'meta':
            return (
              <p key={i} className="cite text-text-on-paper-muted">
                {block.text}
              </p>
            );
          case 'heading':
            return (
              <h4 key={i} className="pt-1 text-[14.5px] font-semibold" style={accent ? { color: accent } : undefined}>
                {block.text}
              </h4>
            );
          case 'paragraph':
            return (
              <p key={i} className="whitespace-pre-line">
                {block.text}
              </p>
            );
          case 'list':
            return (
              <ul key={i} className="list-disc space-y-0.5 pl-5">
                {block.items.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            );
          case 'source': {
            const href = safeUrl(block.href);
            return (
              <p key={i}>
                {block.lead}{' '}
                {href ? (
                  <a href={href} target="_blank" rel="noopener noreferrer" className="text-seal-600 underline underline-offset-4">
                    {block.label}
                  </a>
                ) : (
                  block.label
                )}
              </p>
            );
          }
          case 'note':
            return (
              <p key={i} className="text-[12.5px] italic text-text-on-paper-muted">
                {block.text}
              </p>
            );
          case 'signature':
            return (
              <p key={i} className="whitespace-pre-line pt-2">
                {block.lines.join('\n')}
              </p>
            );
          case 'rule':
            return <hr key={i} className="border-black/10" />;
        }
      })}
    </div>
  );
}
