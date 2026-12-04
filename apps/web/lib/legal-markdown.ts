/**
 * The structure of a legal text in `apps/api/legal/*.md`, without rendering it.
 *
 * Kept apart from `legal-document.tsx` so the parsing - which decides what a
 * person sees of the text they accept - is testable without React or Next.
 */

export interface LegalSource {
  title: string;
  version: string;
  intro: string[];
  sections: { id: string; title: string; body: string[] }[];
}

export function parseLegalSource(source: string): LegalSource {
  const lines = source.replace(/\r\n/g, '\n').split('\n');
  let title = '';
  let version = '';
  const intro: string[] = [];
  const sections: LegalSource['sections'] = [];

  for (const line of lines) {
    const h1 = /^# (.+)$/.exec(line);
    const h2 = /^## (.+)$/.exec(line);
    const ver = /^Sürüm: (.+)$/.exec(line);
    if (h1 && !title) title = h1[1]!.trim();
    else if (ver && !version && sections.length === 0) version = ver[1]!.trim();
    else if (h2) {
      const { text, id } = splitHeading(h2[1]!);
      sections.push({ id, title: text, body: [] });
    } else if (sections.length === 0) intro.push(line);
    else sections[sections.length - 1]!.body.push(line);
  }

  if (!title || !version) throw new Error('legal document needs a "# title" and a "Sürüm:" line');
  return { title, version, intro, sections };
}

/** "3. Haklarınız {#haklariniz}" → the title without its number, and an id. */
export function splitHeading(heading: string): { text: string; id: string } {
  const explicit = /\s*\{#([a-z0-9-]+)\}\s*$/.exec(heading);
  const withoutId = explicit ? heading.slice(0, explicit.index) : heading;
  const text = withoutId.replace(/^\d+\.\s+/, '').trim();
  return { text, id: explicit ? explicit[1]! : slugify(text) };
}

function slugify(text: string): string {
  const map: Record<string, string> = { ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u', â: 'a', î: 'i', û: 'u' };
  return text
    .toLocaleLowerCase('tr')
    .replace(/[çğıöşüâîû]/g, (c) => map[c] ?? c)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

export type LegalBlock =
  | { kind: 'p'; text: string }
  | { kind: 'h3'; text: string }
  | { kind: 'ul' | 'ol'; items: string[] }
  | { kind: 'table'; head: string[]; rows: string[][] };

export function toBlocks(lines: readonly string[]): LegalBlock[] {
  const blocks: LegalBlock[] = [];
  let paragraph: string[] = [];
  const flush = () => {
    if (paragraph.length) blocks.push({ kind: 'p', text: paragraph.join(' ') });
    paragraph = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const bullet = /^(\s*)(-|\d+\.)\s+(.*)$/.exec(line);
    if (!line.trim()) {
      flush();
    } else if (line.startsWith('### ')) {
      flush();
      blocks.push({ kind: 'h3', text: line.slice(4).trim() });
    } else if (line.trim().startsWith('|')) {
      flush();
      const table: string[][] = [];
      while (i < lines.length && lines[i]!.trim().startsWith('|')) {
        table.push(cells(lines[i]!));
        i++;
      }
      i--;
      const [head = [], , ...rows] = table;
      blocks.push({ kind: 'table', head, rows });
    } else if (bullet && bullet[1]!.length === 0) {
      flush();
      const kind = bullet[2] === '-' ? 'ul' : 'ol';
      const last = blocks[blocks.length - 1];
      if (last && last.kind === kind && lines[i - 1]?.trim()) last.items.push(bullet[3]!);
      else blocks.push({ kind, items: [bullet[3]!] });
    } else if (/^\s+\S/.test(line) && blocks.length && !paragraph.length) {
      // A continuation line of the list item above it.
      const last = blocks[blocks.length - 1]!;
      if (last.kind === 'ul' || last.kind === 'ol') last.items[last.items.length - 1] += ` ${line.trim()}`;
      else paragraph.push(line.trim());
    } else {
      paragraph.push(line.trim());
    }
  }
  flush();
  return blocks;
}

function cells(row: string): string[] {
  return row.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
}

