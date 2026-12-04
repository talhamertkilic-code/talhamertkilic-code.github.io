import type { Block, ExportLanguage } from './article';

/**
 * HTML for a website editor: semantic, and without a single style.
 *
 * Pasted into WordPress, Wix or Webflow, an article should look like every
 * other article on that site - the site's fonts, colours and spacing - which is
 * exactly what inline styles would prevent. Headings, paragraphs, a list, a
 * link and emphasis are the whole vocabulary, and every editor keeps them.
 */

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Only http(s) becomes a link; anything else is left as text. */
export function safeUrl(url: string): string | null {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.toString() : null;
  } catch {
    return null;
  }
}

export interface HtmlOptions {
  /**
   * False for pasting into a CMS, whose post title is its own field: an `<h1>`
   * in the body would print the title twice.
   */
  includeTitle: boolean;
}

export function toHtml(blocks: readonly Block[], options: HtmlOptions): string {
  const out: string[] = [];
  for (const block of blocks) {
    switch (block.kind) {
      case 'title':
        if (options.includeTitle) out.push(`<h1>${escapeHtml(block.text)}</h1>`);
        break;
      case 'meta':
        out.push(`<p><small>${escapeHtml(block.text)}</small></p>`);
        break;
      case 'heading':
        out.push(`<h2>${escapeHtml(block.text)}</h2>`);
        break;
      case 'paragraph':
        out.push(`<p>${escapeHtml(block.text).replace(/\n/g, '<br>')}</p>`);
        break;
      case 'list':
        out.push(`<ul>${block.items.map((i) => `<li>${escapeHtml(i)}</li>`).join('')}</ul>`);
        break;
      case 'source': {
        const href = safeUrl(block.href);
        const label = escapeHtml(block.label);
        out.push(
          `<p>${escapeHtml(block.lead)} ${href ? `<a href="${escapeHtml(href)}" rel="noopener">${label}</a>` : label}</p>`,
        );
        break;
      }
      case 'note':
        out.push(`<p><em>${escapeHtml(block.text)}</em></p>`);
        break;
      case 'signature':
        out.push(`<p>${block.lines.map(escapeHtml).join('<br>')}</p>`);
        break;
      case 'rule':
        out.push('<hr>');
        break;
    }
  }
  return out.join('\n');
}

/** A complete page, for the downloaded file: opens in any browser, prints to PDF. */
export function toHtmlDocument(blocks: readonly Block[], language: ExportLanguage): string {
  const title = blocks.find((b) => b.kind === 'title');
  return [
    '<!doctype html>',
    `<html lang="${language}">`,
    '<head>',
    '<meta charset="utf-8">',
    `<title>${escapeHtml(title && title.kind === 'title' ? title.text : '')}</title>`,
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<style>body{font-family:Georgia,serif;max-width:42rem;margin:3rem auto;padding:0 1.25rem;line-height:1.65;color:#1a1a1a}small{color:#666}hr{border:0;border-top:1px solid #ddd;margin:2rem 0}</style>',
    '</head>',
    '<body>',
    '<article>',
    toHtml(blocks, { includeTitle: true }),
    '</article>',
    '</body>',
    '</html>',
    '',
  ].join('\n');
}

/** What a clipboard's plain-text flavour carries, for editors that refuse HTML. */
export function toPlainText(blocks: readonly Block[], options: HtmlOptions): string {
  const out: string[] = [];
  for (const block of blocks) {
    switch (block.kind) {
      case 'title':
        if (options.includeTitle) out.push(block.text);
        break;
      case 'meta':
      case 'heading':
      case 'paragraph':
      case 'note':
        out.push(block.text);
        break;
      case 'list':
        out.push(block.items.map((i) => `• ${i}`).join('\n'));
        break;
      case 'source':
        out.push(`${block.lead} ${block.label} — ${block.href}`);
        break;
      case 'signature':
        out.push(block.lines.join('\n'));
        break;
      case 'rule':
        out.push('———');
        break;
    }
  }
  return out.join('\n\n');
}
