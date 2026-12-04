import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { Missing, type LegalSection } from '@/components/legal/LegalPage';
import { parseLegalSource, toBlocks } from './legal-markdown';

/**
 * The three texts a person accepts in the panel, read from the file that is
 * hashed when they accept it.
 *
 * Until 2026-09-28 these pages were React written separately from
 * `apps/api/legal/*.md`. The consent dialog linked here, the API hashed the file,
 * and the two had drifted: the page said twelve months of fees capped liability
 * and the file said one period; the page left the court blank and the file named
 * "the courts of the Republic of Turkey". A register that stores the SHA-256 of a
 * text nobody was shown proves nothing, and under TBK m.23 an ambiguity between
 * two versions of our own terms is read against us. So there is one text, and
 * this page is a rendering of it.
 *
 * The syntax is the small subset those files use - `##` sections, `###`,
 * paragraphs, `-` and `1.` lists, tables, `**bold**`, `*italic*`, `[links](…)`,
 * bare mevzudar.com addresses - and `[doldurulacak: …]` for a company fact that
 * does not exist yet, which is shown the way every other legal page shows one.
 * Nothing here emits raw HTML.
 */

export type LegalDocumentSlug = 'kvkk-aydinlatma' | 'kullanim-kosullari' | 'veri-isleme-sozlesmesi';

export interface ParsedLegalDocument {
  title: string;
  version: string;
  summary: ReactNode;
  sections: LegalSection[];
}

/** Next builds from `apps/web`; the texts live beside the API that hashes them. */
const LEGAL_DIR = join(process.cwd(), '..', 'api', 'legal');

export function readLegalDocument(slug: LegalDocumentSlug): string {
  return readFileSync(join(LEGAL_DIR, `${slug}.md`), 'utf8');
}

export function parseLegalDocument(source: string): ParsedLegalDocument {
  const { title, version, intro, sections } = parseLegalSource(source);
  return {
    title,
    version,
    summary: renderBlocks(intro, 'intro'),
    sections: sections.map((section) => ({
      id: section.id,
      title: section.title,
      content: renderBlocks(section.body, section.id),
    })),
  };
}

function renderBlocks(lines: readonly string[], key: string): ReactNode {
  return toBlocks(lines).map((block, i) => {
    const k = `${key}-${i}`;
    switch (block.kind) {
      case 'p':
        return <p key={k}>{inline(block.text, k)}</p>;
      case 'h3':
        return <h3 key={k}>{inline(block.text, k)}</h3>;
      case 'ul':
      case 'ol': {
        const List = block.kind;
        return (
          <List key={k}>
            {block.items.map((item, j) => (
              <li key={j}>{inline(item, `${k}-${j}`)}</li>
            ))}
          </List>
        );
      }
      case 'table':
        return (
          <div key={k} className="legal-table">
            <table>
              <thead>
                <tr>
                  {block.head.map((cell, j) => (
                    <th key={j}>{inline(cell, `${k}-h${j}`)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {block.rows.map((row, r) => (
                  <tr key={r}>
                    {row.map((cell, j) => (
                      <td key={j}>{inline(cell, `${k}-${r}-${j}`)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
    }
  });
}

const INLINE =
  /(\*\*([^*]+)\*\*)|(\*([^*]+)\*)|(\[doldurulacak: ([^\]]+)\])|(\[([^\]]+)\]\(([^)\s]+)\))|(https:\/\/mevzudar\.com(\/[^\s),;]*)?)/g;

function inline(text: string, key: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  let n = 0;
  for (const m of text.matchAll(INLINE)) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const k = `${key}-i${n++}`;
    if (m[1]) out.push(<strong key={k}>{inline(m[2]!, k)}</strong>);
    else if (m[3]) out.push(<em key={k}>{inline(m[4]!, k)}</em>);
    else if (m[5]) out.push(<Missing key={k} label={m[6]!} />);
    else if (m[7]) out.push(link(m[9]!, inline(m[8]!, k), k));
    else if (m[10]) out.push(link(m[10], m[11] ?? '/', k));
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

/** Our own addresses become in-site links, so a preview build does not send people to production. */
function link(href: string, label: ReactNode, key: string): ReactNode {
  const own = /^https:\/\/mevzudar\.com(\/.*)?$/.exec(href);
  if (own) return <Link key={key} href={own[1] ?? '/'}>{label}</Link>;
  if (href.startsWith('/')) return <Link key={key} href={href}>{label}</Link>;
  return (
    <a key={key} href={href} rel="noreferrer">
      {label}
    </a>
  );
}
