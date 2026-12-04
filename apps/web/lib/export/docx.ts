import type { Block, Letterhead } from './article';
import { safeUrl } from './html';
import { zip, type ZipEntry } from './zip';

/**
 * A Word document, built in the browser.
 *
 * The smallest package Word opens without complaint: the content types, the
 * document, its styles, and - when the firm has set a letterhead on this
 * device - a header with its logo and name on every page. Styles are named the
 * way Word names its own (Title, Heading 1, …), so a firm that pastes the text
 * into its own letterhead template gets the template's look, not ours.
 */

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PKG_REL = 'http://schemas.openxmlformats.org/package/2006/relationships';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

export function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    // Characters XML 1.0 cannot carry at all - a pasted form feed, say.
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
}

/** Runs for a line of text, with line breaks kept as breaks. */
function runs(text: string, rPr = ''): string {
  return text
    .split('\n')
    .map((line, i) => `${i > 0 ? `<w:r>${rPr}<w:br/></w:r>` : ''}<w:r>${rPr}<w:t xml:space="preserve">${escapeXml(line)}</w:t></w:r>`)
    .join('');
}

function paragraph(style: string, content: string): string {
  return `<w:p><w:pPr><w:pStyle w:val="${style}"/></w:pPr>${content}</w:p>`;
}

export interface Image {
  bytes: Uint8Array;
  extension: 'png' | 'jpeg';
  width: number;
  height: number;
}

/** A PNG or JPEG data URL, with its pixel size read from the file itself. */
export function imageFromDataUrl(dataUrl: string): Image | null {
  const m = /^data:image\/(png|jpeg|jpg);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!m) return null;
  const binary = atob(m[2] as string);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  const size = pixelSize(bytes);
  if (!size) return null;
  return { bytes, extension: m[1] === 'png' ? 'png' : 'jpeg', ...size };
}

function pixelSize(bytes: Uint8Array): { width: number; height: number } | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // PNG: the signature, then IHDR with width and height.
  if (bytes.length > 24 && view.getUint32(0) === 0x89504e47) {
    return { width: view.getUint32(16), height: view.getUint32(20) };
  }
  // JPEG: walk the segments to a start-of-frame marker.
  if (bytes.length > 4 && view.getUint16(0) === 0xffd8) {
    let at = 2;
    while (at + 9 < bytes.length) {
      if (bytes[at] !== 0xff) return null;
      const marker = bytes[at + 1] as number;
      const length = view.getUint16(at + 2);
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { height: view.getUint16(at + 5), width: view.getUint16(at + 7) };
      }
      at += 2 + length;
    }
  }
  return null;
}

/** A logo sized for a letterhead: 1.4 cm tall, never wider than 6 cm. */
function logoExtent(image: Image): { cx: number; cy: number } {
  const EMU_PER_CM = 360000;
  let cy = Math.round(1.4 * EMU_PER_CM);
  let cx = Math.round((cy * image.width) / Math.max(image.height, 1));
  const maxCx = 6 * EMU_PER_CM;
  if (cx > maxCx) {
    cy = Math.round((cy * maxCx) / cx);
    cx = maxCx;
  }
  return { cx, cy };
}

function styles(accent: string): string {
  const color = accent.replace('#', '');
  const style = (id: string, name: string, pPr: string, rPr: string, extra = '') =>
    `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/>${extra}<w:pPr>${pPr}</w:pPr><w:rPr>${rPr}</w:rPr></w:style>`;
  return [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    `<w:styles xmlns:w="${W}">`,
    '<w:docDefaults>',
    '<w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri" w:eastAsia="Calibri"/><w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="tr-TR"/></w:rPr></w:rPrDefault>',
    '<w:pPrDefault><w:pPr><w:spacing w:after="160" w:line="300" w:lineRule="auto"/></w:pPr></w:pPrDefault>',
    '</w:docDefaults>',
    '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>',
    style('Title', 'Title', '<w:spacing w:after="120"/>', `<w:rFonts w:ascii="Georgia" w:hAnsi="Georgia"/><w:color w:val="${color}"/><w:sz w:val="40"/><w:szCs w:val="40"/>`, '<w:qFormat/>'),
    style('Heading1', 'heading 1', '<w:keepNext/><w:spacing w:before="280" w:after="80"/><w:outlineLvl w:val="0"/>', `<w:rFonts w:ascii="Georgia" w:hAnsi="Georgia"/><w:b/><w:color w:val="${color}"/><w:sz w:val="28"/><w:szCs w:val="28"/>`, '<w:qFormat/>'),
    style('Heading2', 'heading 2', '<w:keepNext/><w:spacing w:before="200" w:after="60"/><w:outlineLvl w:val="1"/>', '<w:b/><w:sz w:val="24"/><w:szCs w:val="24"/>', '<w:qFormat/>'),
    style('Meta', 'Mevzuat Künye', '<w:spacing w:after="240"/>', '<w:color w:val="666666"/><w:sz w:val="18"/><w:szCs w:val="18"/>'),
    style('ListItem', 'Mevzuat Liste', '<w:spacing w:after="60"/><w:ind w:left="360" w:hanging="220"/>', ''),
    style('Note', 'Mevzuat Not', '<w:spacing w:before="240"/>', '<w:i/><w:color w:val="666666"/><w:sz w:val="18"/><w:szCs w:val="18"/>'),
    style('Signature', 'Signature', '<w:spacing w:before="360" w:after="0"/>', ''),
    style('Header', 'header', '<w:spacing w:after="0"/>', `<w:color w:val="${color}"/><w:sz w:val="18"/><w:szCs w:val="18"/>`),
    '<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:rPr><w:color w:val="1F4E79"/><w:u w:val="single"/></w:rPr></w:style>',
    '</w:styles>',
  ].join('');
}

export interface DocxOptions {
  /** `#rrggbb` for titles, headings and the header line; the firm's colour if it has one. */
  accent: string;
  /** Put into a page header; its name and logo are the letterhead. */
  letterhead: Letterhead | null;
  now?: Date;
}

export function toDocx(blocks: readonly Block[], options: DocxOptions): Uint8Array {
  const accent = /^#[0-9a-fA-F]{6}$/.test(options.accent) ? options.accent : '#1a1a1a';
  const links: { id: string; target: string }[] = [];
  const body: string[] = [];

  for (const block of blocks) {
    switch (block.kind) {
      case 'title':
        body.push(paragraph('Title', runs(block.text)));
        break;
      case 'meta':
        body.push(paragraph('Meta', runs(block.text)));
        break;
      case 'heading':
        body.push(paragraph('Heading1', runs(block.text)));
        break;
      case 'paragraph':
        body.push(paragraph('Normal', runs(block.text)));
        break;
      case 'list':
        for (const item of block.items) body.push(paragraph('ListItem', runs(`• ${item}`)));
        break;
      case 'source': {
        const href = safeUrl(block.href);
        let content = runs(`${block.lead} `);
        if (href) {
          const id = `rIdLink${links.length + 1}`;
          links.push({ id, target: href });
          content += `<w:hyperlink r:id="${id}" w:history="1">${runs(block.label, '<w:rPr><w:rStyle w:val="Hyperlink"/></w:rPr>')}</w:hyperlink>`;
        } else {
          content += runs(block.label);
        }
        body.push(paragraph('Normal', content));
        break;
      }
      case 'note':
        body.push(paragraph('Note', runs(block.text)));
        break;
      case 'signature':
        body.push(paragraph('Signature', runs(block.lines.join('\n'))));
        break;
      case 'rule':
        body.push(
          `<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="4" w:space="1" w:color="D9D9D9"/></w:pBdr><w:spacing w:after="240"/></w:pPr></w:p>`,
        );
        break;
    }
  }

  const lh = options.letterhead;
  const logo = lh?.logoDataUrl ? imageFromDataUrl(lh.logoDataUrl) : null;
  const hasHeader = Boolean(lh && (lh.firmName.trim() || logo));

  const sectPr = [
    '<w:sectPr>',
    hasHeader ? '<w:headerReference w:type="default" r:id="rIdHeader"/>' : '',
    '<w:pgSz w:w="11906" w:h="16838"/>',
    '<w:pgMar w:top="1418" w:right="1304" w:bottom="1304" w:left="1304" w:header="567" w:footer="567" w:gutter="0"/>',
    '</w:sectPr>',
  ].join('');

  const document = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    `<w:document xmlns:w="${W}" xmlns:r="${R}"><w:body>`,
    body.join(''),
    sectPr,
    '</w:body></w:document>',
  ].join('');

  const documentRels = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    `<Relationships xmlns="${PKG_REL}">`,
    `<Relationship Id="rIdStyles" Type="${REL}/styles" Target="styles.xml"/>`,
    hasHeader ? `<Relationship Id="rIdHeader" Type="${REL}/header" Target="header1.xml"/>` : '',
    ...links.map((l) => `<Relationship Id="${l.id}" Type="${REL}/hyperlink" Target="${escapeXml(l.target)}" TargetMode="External"/>`),
    '</Relationships>',
  ].join('');

  const entries: ZipEntry[] = [];
  const encode = (s: string) => new TextEncoder().encode(s);

  entries.push({
    name: '[Content_Types].xml',
    data: encode(
      [
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">',
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>',
        '<Default Extension="xml" ContentType="application/xml"/>',
        '<Default Extension="png" ContentType="image/png"/>',
        '<Default Extension="jpeg" ContentType="image/jpeg"/>',
        '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>',
        '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>',
        hasHeader
          ? '<Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>'
          : '',
        '</Types>',
      ].join(''),
    ),
  });
  entries.push({
    name: '_rels/.rels',
    data: encode(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="${PKG_REL}"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="word/document.xml"/></Relationships>`,
    ),
  });
  entries.push({ name: 'word/document.xml', data: encode(document) });
  entries.push({ name: 'word/_rels/document.xml.rels', data: encode(documentRels) });
  entries.push({ name: 'word/styles.xml', data: encode(styles(accent)) });

  if (hasHeader && lh) {
    const parts: string[] = [];
    if (logo) {
      const { cx, cy } = logoExtent(logo);
      parts.push(
        '<w:p><w:pPr><w:pStyle w:val="Header"/></w:pPr><w:r><w:drawing>',
        '<wp:inline distT="0" distB="0" distL="0" distR="0">',
        `<wp:extent cx="${cx}" cy="${cy}"/>`,
        '<wp:docPr id="1" name="Logo"/>',
        '<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">',
        '<pic:pic><pic:nvPicPr><pic:cNvPr id="0" name="logo"/><pic:cNvPicPr/></pic:nvPicPr>',
        '<pic:blipFill><a:blip r:embed="rIdLogo"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>',
        `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>`,
        '</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>',
      );
    }
    if (lh.firmName.trim()) {
      parts.push(
        `<w:p><w:pPr><w:pStyle w:val="Header"/><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="4" w:color="${accent.replace('#', '')}"/></w:pBdr></w:pPr>${runs(lh.firmName.trim())}</w:p>`,
      );
    }
    entries.push({
      name: 'word/header1.xml',
      data: encode(
        [
          '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
          `<w:hdr xmlns:w="${W}" xmlns:r="${R}"`,
          ' xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"',
          ' xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"',
          ' xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">',
          parts.join(''),
          '</w:hdr>',
        ].join(''),
      ),
    });
    if (logo) {
      entries.push({
        name: 'word/_rels/header1.xml.rels',
        data: encode(
          `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="${PKG_REL}"><Relationship Id="rIdLogo" Type="${REL}/image" Target="media/logo.${logo.extension}"/></Relationships>`,
        ),
      });
      entries.push({ name: `word/media/logo.${logo.extension}`, data: logo.bytes });
    }
  }

  return zip(entries, options.now);
}
