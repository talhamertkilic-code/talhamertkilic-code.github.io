import type { Block } from './article';
import { safeUrl } from './html';

/**
 * Markdown, for sites built from files - Hugo, Jekyll, Astro, Ghost, Notion.
 *
 * Text is escaped so that a summary mentioning "*" or starting with "1." does
 * not turn into emphasis or a list on the firm's site.
 */

export function escapeMarkdown(text: string): string {
  return text
    .replace(/([\\`*_[\]{}<>|])/g, '\\$1')
    .split('\n')
    // A line that begins like a heading, a list item or a numbered item is
    // escaped at its start; ">" is already escaped above.
    .map((line) => line.replace(/^(\s*)(#{1,6}|[+-])(?=\s)/, '$1\\$2').replace(/^(\s*)(\d+)\.(?=\s)/, '$1$2\\.'))
    .join('\n');
}

/** A link label cannot close its own brackets; a URL cannot close its own parenthesis. */
function link(label: string, url: string): string {
  const href = safeUrl(url);
  const text = escapeMarkdown(label);
  return href ? `[${text}](<${href.replace(/[<>]/g, encodeURIComponent)}>)` : text;
}

export function toMarkdown(blocks: readonly Block[]): string {
  const out: string[] = [];
  for (const block of blocks) {
    switch (block.kind) {
      case 'title':
        out.push(`# ${escapeMarkdown(block.text)}`);
        break;
      case 'meta':
        out.push(`*${escapeMarkdown(block.text)}*`);
        break;
      case 'heading':
        out.push(`## ${escapeMarkdown(block.text)}`);
        break;
      case 'paragraph':
        // Two trailing spaces keep a line break inside a paragraph.
        out.push(escapeMarkdown(block.text).replace(/\n/g, '  \n'));
        break;
      case 'list':
        out.push(block.items.map((i) => `- ${escapeMarkdown(i)}`).join('\n'));
        break;
      case 'source':
        out.push(`${escapeMarkdown(block.lead)} ${link(block.label, block.href)}`);
        break;
      case 'note':
        out.push(`*${escapeMarkdown(block.text)}*`);
        break;
      case 'signature':
        out.push(block.lines.map(escapeMarkdown).join('  \n'));
        break;
      case 'rule':
        out.push('---');
        break;
    }
  }
  return `${out.join('\n\n')}\n`;
}
