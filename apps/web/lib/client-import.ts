import {
  LICENSES,
  LICENSE_LABELS_TR,
  LICENSE_SHORT_TR,
  SECTORS,
  SECTOR_LABELS_TR,
  SECTOR_SHORT_TR,
  TOPICS,
  TOPIC_LABELS_TR,
  type Language,
  type License,
  type Sector,
  type Topic,
} from './taxonomy';

/**
 * A firm's client spreadsheet, read in the browser.
 *
 * The file never leaves the firm's computer. It is opened here, the address and
 * the labels are taken from each row, and only those are sent to the API - so a
 * column of names or phone numbers in the firm's own spreadsheet is never read
 * past its header, let alone stored (CLAUDE.md red line #6). The screen says so,
 * and names the columns it ignored.
 *
 * Two formats, because those are the two a Turkish law office actually has:
 *
 * - CSV as Excel writes it here: semicolon-separated (the comma is the decimal
 *   separator in a Turkish locale) and, unless the user chose otherwise,
 *   Windows-1254 rather than UTF-8. Decoded strictly as UTF-8 first, and as
 *   1254 when that fails - reading 1254 as UTF-8 turns "Yatırımcı" into
 *   replacement characters and every Turkish label into an unknown value.
 * - .xlsx, read without a library: it is a zip of XML parts, the browser can
 *   inflate with `DecompressionStream`, and the parts needed are two. A
 *   dependency for that would be the largest thing this page loads, and a
 *   spreadsheet parser from npm is a supply-chain risk on the one screen where
 *   a firm hands us its client list.
 *
 * Cell values are matched to the closed lists by key, by full label or by the
 * short label the panel shows, ignoring case and Turkish diacritics - "Ödeme
 * kuruluşu", "odeme kurulusu" and "payment_institution" are the same value. A
 * value that matches nothing is reported beside its row and left out; it never
 * becomes free text.
 */

export type ImportField = 'email' | 'segments' | 'sectors' | 'licenses' | 'topics' | 'language';

export interface ParsedRow {
  /** The row's number in the firm's file, header included, as Excel shows it. */
  line: number;
  email: string;
  segments: ('entrepreneur' | 'investor')[];
  sectors: Sector[];
  licenses: License[];
  topics: Topic[];
  language: Language;
  /** Why this row cannot be imported. Empty when it can. */
  problems: string[];
  /** Values that matched no label; the row is still importable without them. */
  unknown: string[];
}

export interface ParsedFile {
  rows: ParsedRow[];
  /** Which column each field was read from, by header text. */
  columns: Partial<Record<ImportField, string>>;
  /** Header cells that were not read - "Ad Soyad", "Telefon". Shown, never sent. */
  ignored: string[];
  /** The file had more data rows than one import takes; the rest were not read. */
  truncated: boolean;
}

export const MAX_ROWS = 2_000;
/** Bigger than any client list; small enough that a zip bomb stops here. */
const MAX_INFLATED_BYTES = 40 * 1024 * 1024;

/* ------------------------------------------------------------------------ */
/* Text                                                                     */
/* ------------------------------------------------------------------------ */

/** UTF-8 when the bytes are valid UTF-8, Windows-1254 otherwise; BOM removed. */
export function decodeText(bytes: Uint8Array): string {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    text = new TextDecoder('windows-1254').decode(bytes);
  }
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/** Lower case, Turkish-aware, without diacritics or punctuation: the form labels are compared in. */
export function normalise(value: string): string {
  return value
    .toLocaleLowerCase('tr')
    .replace(/ı/g, 'i')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/* ------------------------------------------------------------------------ */
/* CSV                                                                      */
/* ------------------------------------------------------------------------ */

/** The delimiter the first line uses most, outside quotes: `;`, `,` or a tab. */
function detectDelimiter(text: string): string {
  const firstLine = text.split(/\r?\n/, 1)[0] ?? '';
  let best = ';';
  let bestCount = -1;
  for (const candidate of [';', ',', '\t']) {
    let count = 0;
    let quoted = false;
    for (const ch of firstLine) {
      if (ch === '"') quoted = !quoted;
      else if (ch === candidate && !quoted) count += 1;
    }
    if (count > bestCount) {
      best = candidate;
      bestCount = count;
    }
  }
  return best;
}

/** RFC 4180, with the delimiter detected: quoted fields may hold delimiters, quotes and newlines. */
export function parseCsv(text: string): string[][] {
  const delimiter = detectDelimiter(text);
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          quoted = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"' && field.length === 0) {
      quoted = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((cell) => cell.trim().length > 0));
}

/* ------------------------------------------------------------------------ */
/* XLSX                                                                     */
/* ------------------------------------------------------------------------ */

interface ZipEntry {
  method: number;
  compressedSize: number;
  localHeaderOffset: number;
}

function zipEntries(bytes: Uint8Array): Map<string, ZipEntry> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // The end-of-central-directory record is in the last 22 + 65535 bytes.
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 65_535); i -= 1) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new ImportError('Dosya bir Excel (.xlsx) dosyası gibi görünmüyor.');

  const count = view.getUint16(eocd + 10, true);
  let offset = view.getUint32(eocd + 16, true);
  const entries = new Map<string, ZipEntry>();
  const names = new TextDecoder('utf-8');

  for (let n = 0; n < count; n += 1) {
    if (offset + 46 > bytes.length || view.getUint32(offset, true) !== 0x02014b50) {
      throw new ImportError('Excel dosyası bozuk görünüyor.');
    }
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    const name = names.decode(bytes.subarray(offset + 46, offset + 46 + nameLength));
    entries.set(name, {
      method: view.getUint16(offset + 10, true),
      compressedSize: view.getUint32(offset + 20, true),
      localHeaderOffset: view.getUint32(offset + 42, true),
    });
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

async function inflate(data: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new ImportError('Tarayıcınız Excel dosyasını açamıyor. Dosyayı CSV olarak kaydedip yükleyin.');
  }
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > MAX_INFLATED_BYTES) {
      await reader.cancel();
      throw new ImportError('Excel dosyası beklenenden çok büyük; müvekkil listesini ayrı bir dosyaya alın.');
    }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}

async function readEntry(bytes: Uint8Array, entries: Map<string, ZipEntry>, name: string): Promise<string | null> {
  const entry = entries.get(name);
  if (!entry) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const at = entry.localHeaderOffset;
  if (view.getUint32(at, true) !== 0x04034b50) throw new ImportError('Excel dosyası bozuk görünüyor.');
  const start = at + 30 + view.getUint16(at + 26, true) + view.getUint16(at + 28, true);
  const data = bytes.subarray(start, start + entry.compressedSize);
  if (entry.method === 0) return new TextDecoder('utf-8').decode(data);
  if (entry.method === 8) return new TextDecoder('utf-8').decode(await inflate(data));
  throw new ImportError('Excel dosyası desteklenmeyen bir sıkıştırma kullanıyor; CSV olarak kaydedip deneyin.');
}

function xmlText(value: string): string {
  return value
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(Number(dec)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

/** The visible text of an `<si>` or `<is>`: every `<t>`, rich-text runs included, phonetic hints left out. */
function runText(xml: string): string {
  const withoutPhonetic = xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '');
  let text = '';
  for (const m of withoutPhonetic.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)) text += xmlText(m[1] ?? '');
  return text;
}

function columnIndex(ref: string): number {
  const letters = /^[A-Z]+/.exec(ref)?.[0] ?? 'A';
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

/** The first worksheet of an .xlsx, as rows of text. */
export async function readXlsx(bytes: Uint8Array): Promise<string[][]> {
  const entries = zipEntries(bytes);

  // The first sheet in the workbook's own order, not whichever file is named sheet1.
  let sheetPath = 'xl/worksheets/sheet1.xml';
  const workbook = await readEntry(bytes, entries, 'xl/workbook.xml');
  const rels = await readEntry(bytes, entries, 'xl/_rels/workbook.xml.rels');
  const firstSheet = workbook ? /<sheet\b[^>]*\br:id="([^"]+)"/.exec(workbook)?.[1] : undefined;
  if (firstSheet && rels) {
    const rel = new RegExp(`<Relationship\\b[^>]*\\bId="${firstSheet}"[^>]*\\bTarget="([^"]+)"`).exec(rels)
      ?? new RegExp(`<Relationship\\b[^>]*\\bTarget="([^"]+)"[^>]*\\bId="${firstSheet}"`).exec(rels);
    const target = rel?.[1];
    if (target) sheetPath = target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`;
  }

  const sheet = await readEntry(bytes, entries, sheetPath);
  if (!sheet) throw new ImportError('Excel dosyasında çalışma sayfası bulunamadı.');
  const sharedXml = await readEntry(bytes, entries, 'xl/sharedStrings.xml');
  const shared = sharedXml ? [...sharedXml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)].map((m) => runText(m[1] ?? '')) : [];

  const rows: string[][] = [];
  for (const rowMatch of sheet.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    const cells: string[] = [];
    for (const cell of (rowMatch[1] ?? '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = cell[1] ?? '';
      const body = cell[2] ?? '';
      const ref = /\br="([A-Z]+\d+)"/.exec(attrs)?.[1];
      const type = /\bt="([^"]+)"/.exec(attrs)?.[1];
      const raw = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1];
      let value = '';
      if (type === 's' && raw !== undefined) value = shared[Number(raw)] ?? '';
      else if (type === 'inlineStr') value = runText(body);
      else if (raw !== undefined) value = xmlText(raw);
      const index = ref ? columnIndex(ref) : cells.length;
      while (cells.length < index) cells.push('');
      cells[index] = value;
    }
    if (cells.some((c) => c.trim().length > 0)) rows.push(cells);
    if (rows.length > MAX_ROWS + 1) break;
  }
  return rows;
}

/* ------------------------------------------------------------------------ */
/* Columns and values                                                       */
/* ------------------------------------------------------------------------ */

const HEADER_WORDS: Record<ImportField, readonly string[]> = {
  email: ['e posta', 'eposta', 'email', 'e mail', 'mail', 'posta', 'e posta adresi', 'adres'],
  segments: ['segment', 'segmentler', 'segmenti', 'musteri tipi', 'tip', 'tur'],
  sectors: ['sektor', 'sektorler', 'sektoru', 'faaliyet', 'sector', 'sectors', 'industry'],
  licenses: ['lisans', 'lisanslar', 'statu', 'lisans statu', 'lisans ve statu', 'license', 'licenses'],
  topics: ['konu', 'konular', 'ilgi alani', 'ilgi alanlari', 'topics', 'topic'],
  language: ['dil', 'ozet dili', 'language', 'lang'],
};

function fieldForHeader(header: string): ImportField | null {
  const h = normalise(header);
  if (!h) return null;
  for (const [field, words] of Object.entries(HEADER_WORDS) as [ImportField, readonly string[]][]) {
    if (words.includes(h)) return field;
  }
  if (h.includes('posta') || h.includes('mail')) return 'email';
  return null;
}

function dictionary<T extends string>(values: readonly T[], ...labels: Record<T, string>[]): Map<string, T> {
  const map = new Map<string, T>();
  for (const value of values) {
    map.set(normalise(value), value);
    map.set(normalise(value.replace(/_/g, ' ')), value);
    for (const label of labels) map.set(normalise(label[value]), value);
  }
  return map;
}

const SECTOR_TERMS = dictionary(SECTORS, SECTOR_LABELS_TR, SECTOR_SHORT_TR);
const LICENSE_TERMS = dictionary(LICENSES, LICENSE_LABELS_TR, LICENSE_SHORT_TR);
const TOPIC_TERMS = dictionary(TOPICS, TOPIC_LABELS_TR);
const SEGMENT_TERMS = new Map<string, ('entrepreneur' | 'investor')[]>([
  ['yatirimci', ['investor']],
  ['investor', ['investor']],
  ['y', ['investor']],
  ['girisimci', ['entrepreneur']],
  ['entrepreneur', ['entrepreneur']],
  ['g', ['entrepreneur']],
  ['her ikisi', ['entrepreneur', 'investor']],
  ['ikisi', ['entrepreneur', 'investor']],
  ['both', ['entrepreneur', 'investor']],
  ['yatirimci ve girisimci', ['entrepreneur', 'investor']],
  ['girisimci ve yatirimci', ['entrepreneur', 'investor']],
]);
const LANGUAGE_TERMS = new Map<string, Language>([
  ['tr', 'tr'], ['turkce', 'tr'], ['turkish', 'tr'],
  ['en', 'en'], ['ingilizce', 'en'], ['english', 'en'], ['eng', 'en'],
  ['de', 'de'], ['almanca', 'de'], ['german', 'de'], ['deutsch', 'de'], ['ger', 'de'],
]);

/** A cell holding several values: "Ödeme kuruluşu, Banka" or "fintech; bank". */
function splitValues(cell: string): string[] {
  const whole = normalise(cell);
  if (!whole) return [];
  return cell.split(/[,;|/\n]+/).map((v) => v.trim()).filter((v) => v.length > 0);
}

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/;

/**
 * The address inside a cell, without whoever it belongs to.
 *
 * Mail clients and CRM exports write a recipient as `Ali Veli
 * <ali@ornek.com>`, and a firm pasting that column had every row refused as
 * "not an address". The name in front of it is dropped here, in the browser,
 * and never reaches the API: we do not hold clients' names (red line #6).
 */
function addressIn(cell: string): string {
  const angled = /<\s*([^<>\s]+@[^<>\s]+)\s*>/.exec(cell);
  return (angled?.[1] ?? cell).trim();
}

/** How far down a file the real table may start. */
const MAX_PREAMBLE_ROWS = 10;

export const NO_SEGMENT = 'Segment yok: yatırımcı, girişimci ya da her ikisi.';

/**
 * The same rows, with one segment given to those that have none.
 *
 * A file of addresses and nothing else is the commonest list a firm has, and
 * every row of it is unimportable: who a client is decides what they are sent,
 * and the product does not decide that for them (red line #3). So the firm may
 * say what the whole file is - once, in the preview, as their own statement.
 * Nothing is assumed while they have not: rows that name a segment keep theirs.
 */
export function withSegments(
  rows: readonly ParsedRow[],
  segments: readonly ('entrepreneur' | 'investor')[],
): ParsedRow[] {
  if (segments.length === 0) return [...rows];
  return rows.map((row) =>
    row.segments.length > 0
      ? row
      : { ...row, segments: [...segments], problems: row.problems.filter((p) => p !== NO_SEGMENT) },
  );
}

/**
 * Where the table starts, and whether its first row is a header.
 *
 * A client list rarely begins at cell A1. "MÜVEKKİL LİSTESİ - 2026", a blank
 * line, then the header is what a spreadsheet a person maintains looks like,
 * and taking row one as the header made the real header a data row and every
 * row below it unimportable - measured on exactly that shape. So the first row
 * that names a column, or that holds an address, is where reading begins;
 * anything above it is the firm's own title.
 */
function tableStart(table: readonly (readonly string[])[]): { headerAt: number | null; bodyAt: number } {
  const limit = Math.min(table.length, MAX_PREAMBLE_ROWS);
  for (let i = 0; i < limit; i += 1) {
    const row = table[i] ?? [];
    if (row.some((cell) => EMAIL.test(addressIn(cell)))) return { headerAt: null, bodyAt: i };
    if (row.some((cell) => fieldForHeader(cell) !== null)) return { headerAt: i, bodyAt: i + 1 };
  }
  // Nothing recognisable: the old reading, so a file we cannot understand is at
  // least read the way it always was.
  return { headerAt: 0, bodyAt: 1 };
}

/**
 * Rows of cells to rows of clients.
 *
 * The first row that names a column is the header; a row of addresses before
 * one means the file has no header and is read as addresses in the first
 * column - the one layout that can be guessed without guessing wrong.
 */
export function interpret(table: readonly (readonly string[])[]): ParsedFile {
  const { headerAt, bodyAt } = tableStart(table);
  const header = headerAt === null ? [] : (table[headerAt] ?? []);
  const body = table.slice(bodyAt);

  const index: Partial<Record<ImportField, number>> = {};
  const columns: Partial<Record<ImportField, string>> = {};
  const ignored: string[] = [];
  header.forEach((cell, i) => {
    const field = fieldForHeader(cell);
    if (field && index[field] === undefined) {
      index[field] = i;
      columns[field] = cell.trim();
    } else if (cell.trim()) {
      ignored.push(cell.trim());
    }
  });
  if (index.email === undefined) {
    // No header named it: the column where addresses actually are.
    const guess = (body[0] ?? []).findIndex((cell) => EMAIL.test(addressIn(cell)));
    index.email = guess >= 0 ? guess : 0;
    columns.email = header[index.email]?.trim() || `${index.email + 1}. sütun`;
    const dropped = header[index.email]?.trim();
    const at = dropped ? ignored.indexOf(dropped) : -1;
    if (at >= 0) ignored.splice(at, 1);
  }

  const truncated = body.length > MAX_ROWS;
  const rows = body.slice(0, MAX_ROWS).map((cells, i): ParsedRow => {
    const cell = (field: ImportField) => {
      const at = index[field];
      return at === undefined ? '' : (cells[at] ?? '').trim();
    };
    const unknown: string[] = [];
    const problems: string[] = [];

    const email = addressIn(cell('email')).toLowerCase();
    if (!EMAIL.test(email)) problems.push(email ? 'Geçerli bir e-posta adresi değil.' : 'E-posta boş.');

    const segments = new Set<'entrepreneur' | 'investor'>();
    for (const value of splitValues(cell('segments'))) {
      const found = SEGMENT_TERMS.get(normalise(value));
      if (found) found.forEach((s) => segments.add(s));
      else unknown.push(value);
    }
    if (segments.size === 0) problems.push(NO_SEGMENT);

    const pick = <T extends string>(field: ImportField, terms: Map<string, T>): T[] => {
      const found = new Set<T>();
      for (const value of splitValues(cell(field))) {
        const match = terms.get(normalise(value));
        if (match) found.add(match);
        else unknown.push(value);
      }
      return [...found];
    };

    const languageCell = cell('language');
    const language = languageCell ? LANGUAGE_TERMS.get(normalise(languageCell)) : 'tr';
    if (languageCell && !language) unknown.push(languageCell);

    return {
      line: bodyAt + i + 1,
      email,
      segments: [...segments],
      sectors: pick('sectors', SECTOR_TERMS),
      licenses: pick('licenses', LICENSE_TERMS),
      topics: pick('topics', TOPIC_TERMS),
      language: language ?? 'tr',
      problems,
      unknown,
    };
  });

  return { rows, columns, ignored, truncated };
}

/** Read a file the firm picked: .xlsx, or CSV/text in either encoding. */
export async function readClientFile(file: { name: string; arrayBuffer(): Promise<ArrayBuffer> }): Promise<ParsedFile> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const name = file.name.toLowerCase();
  if (name.endsWith('.xls')) {
    throw new ImportError('Eski Excel biçimi (.xls) okunamıyor. Dosyayı .xlsx ya da CSV olarak kaydedip yükleyin.');
  }
  const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b;
  const table = name.endsWith('.xlsx') || isZip ? await readXlsx(bytes) : parseCsv(decodeText(bytes));
  if (table.length === 0) throw new ImportError('Dosya boş görünüyor.');
  return interpret(table);
}

/** The template offered for download: Excel-TR's own CSV dialect, with a BOM so the letters survive. */
export function templateCsv(): string {
  return (
    '\uFEFF' +
    [
      'E-posta;Segment;Lisans;Sektör;Konular;Dil',
      'finans@ornekodeme.com;Yatırımcı;Ödeme kuruluşu;Fintek;;Türkçe',
      'hukuk@ornekinsaat.com;Girişimci;Kamu ihalesi;İnşaat;Kamu ihale, İş ve sosyal güvenlik;Türkçe',
      'legal@examplefund.com;Her ikisi;Portföy yönetimi;Sermaye piyasası;;İngilizce',
    ].join('\r\n') +
    '\r\n'
  );
}

export class ImportError extends Error {}

/* ------------------------------------------------------------------------ */
/* What an import would do                                                  */
/* ------------------------------------------------------------------------ */

export type RowOutcome = 'add' | 'update' | 'skip';

export interface RowVerdict {
  row: ParsedRow;
  outcome: RowOutcome;
  reasonTr?: string;
}

/**
 * The preview, worked out against the list the panel holds.
 *
 * The same rules `importClients` applies on the server - a bad row is skipped
 * and named, a repeated address counts once, an opted-out client is never
 * revived, a client already on the list is left alone unless the firm asks for
 * an update. While the panel runs on example data this is the preview; once it
 * is wired, `POST /muvekkiller/toplu` with `onizleme: true` answers instead and
 * the screen shows that answer.
 */
export function previewImport(
  rows: readonly ParsedRow[],
  existing: ReadonlyMap<string, { optedOut: boolean }>,
  updateExisting: boolean,
): RowVerdict[] {
  const seen = new Set<string>();
  return rows.map((row): RowVerdict => {
    if (row.problems.length > 0) return { row, outcome: 'skip', reasonTr: row.problems[0] };
    if (seen.has(row.email)) return { row, outcome: 'skip', reasonTr: 'Dosyada daha önce geçiyor.' };
    seen.add(row.email);
    const current = existing.get(row.email);
    if (current?.optedOut) {
      return { row, outcome: 'skip', reasonTr: 'Abonelikten çıkmış; yeniden eklemek için yeni onay gerekir.' };
    }
    if (current) return updateExisting ? { row, outcome: 'update' } : { row, outcome: 'skip', reasonTr: 'Zaten listede.' };
    return { row, outcome: 'add' };
  });
}
