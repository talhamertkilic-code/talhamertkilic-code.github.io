/**
 * The dates a regulation sets, read out of its own sentences.
 *
 * A compliance calendar is only worth keeping if every date on it can be traced
 * to the sentence that set it, so this is deliberately not a model call. Turkish
 * legislation states its dates in a small number of fixed forms - "1/1/2027
 * tarihinde yürürlüğe girer", "yayımı tarihinde yürürlüğe girer", "yayımından
 * altı ay sonra", "31/12/2026 tarihine kadar", "yürürlüğe girdiği tarihten
 * itibaren altı ay içinde" - and a reader that knows those forms finds the dates
 * without being able to invent one. Every item carries the sentence it came
 * from, cut from the source text itself, so the quote needs no verification: it
 * cannot differ from the source.
 *
 * What it will not do is guess. A period counted from an event the text does
 * not date ("eşiği aştığı tarihten itibaren otuz gün içinde") has no calendar
 * date, and a period counted from "the day this enters into force" in a document
 * with more than one such day is ambiguous; both are left out rather than put on
 * a lawyer's calendar with a date the regulation never gave.
 *
 * Nor does it take every date that stands near the words. Measured on the
 * stored documents (2026-09-19), the first reader put a Court of Cassation
 * ruling's two voting days on the calendar as days of entry into force - the
 * sentence said "yürürlüğe girmiştir" about something else - along with an
 * enforcement bulletin's account of a board seat held until January, and the
 * old filing day of a circular whose whole point was to extend it. A document
 * recounts dates as well as setting them, and the difference is in the grammar:
 * the date has to lead into the words that give it effect, and a date that had
 * already passed when the document was published is history it tells, not a
 * day it sets - unless it says it applies retroactively, which Turkish drafting
 * says as "tarihinden geçerli olmak üzere".
 *
 * Pure: no database, no clock. The caller supplies the publication date.
 */

export type DeadlineKind =
  /** The instrument, or part of it, enters into force. */
  | 'effective'
  /** Something has to be done by this date. */
  | 'deadline';

export type DeadlineBasis =
  /** The date is written in the sentence. */
  | 'explicit_date'
  /** "yayımı tarihinde": the publication date. */
  | 'publication_date'
  /** A period counted from publication; computed. */
  | 'after_publication'
  /** A period counted from the instrument's entry into force; computed. */
  | 'after_effective'
  /** "yayımını izleyen ayın başında" and the like; computed. */
  | 'following_period';

export interface ExtractedDeadline {
  kind: DeadlineKind;
  /** `YYYY-MM-DD`. */
  dueOn: string;
  basis: DeadlineBasis;
  /** The sentence that sets the date, exactly as it appears in the source. */
  quote: string;
  /** Offsets of `quote` in the source text. */
  startOffset: number;
  endOffset: number;
}

/**
 * Stored with every row. Raising it re-reads every document with a text, so a
 * better reader reaches the documents already on firms' calendars.
 */
export const DEADLINE_EXTRACTOR_VERSION = 'd2';

/** A computed date is the sentence's arithmetic, not the sentence's words; the screen says so. */
export function isComputedBasis(basis: DeadlineBasis): boolean {
  return basis !== 'explicit_date' && basis !== 'publication_date';
}

/* -------------------------------------------------------------------------- */
/* Dates and periods                                                          */
/* -------------------------------------------------------------------------- */

const MONTHS: Record<string, number> = {
  ocak: 1, şubat: 2, mart: 3, nisan: 4, mayıs: 5, haziran: 6,
  temmuz: 7, ağustos: 8, eylül: 9, ekim: 10, kasım: 11, aralık: 12,
};

function iso(year: number, month: number, day: number): string | null {
  if (year < 1990 || year > 2100 || month < 1 || month > 12 || day < 1) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return date.toISOString().slice(0, 10);
}

function parts(isoDate: string): [number, number, number] {
  const [y, m, d] = isoDate.split('-').map(Number);
  return [y ?? 0, m ?? 1, d ?? 1];
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** Calendar arithmetic as a Turkish period is counted: a month ends on the same day of the month, or the month's last day. */
export function addPeriod(isoDate: string, amount: number, unit: 'gün' | 'ay' | 'yıl'): string {
  const [y, m, d] = parts(isoDate);
  if (unit === 'gün') {
    const date = new Date(Date.UTC(y, m - 1, d + amount));
    return date.toISOString().slice(0, 10);
  }
  const totalMonths = (y * 12 + (m - 1)) + (unit === 'ay' ? amount : amount * 12);
  const year = Math.floor(totalMonths / 12);
  const month = (totalMonths % 12) + 1;
  const day = Math.min(d, daysInMonth(year, month));
  return iso(year, month, day) ?? isoDate;
}

const ONES: Record<string, number> = {
  bir: 1, iki: 2, üç: 3, dört: 4, beş: 5, altı: 6, yedi: 7, sekiz: 8, dokuz: 9,
};
const TENS: Record<string, number> = {
  on: 10, yirmi: 20, otuz: 30, kırk: 40, elli: 50, altmış: 60, yetmiş: 70, seksen: 80, doksan: 90,
};
const NUMBER_WORD = '(?:yüz|doksan|seksen|yetmiş|altmış|elli|kırk|otuz|yirmi|on|dokuz|sekiz|yedi|altı|beş|dört|üç|iki|bir)';

/** "yüz seksen" → 180, "onbeş" → 15, "6" → 6. Null for anything else. */
export function parseTurkishNumber(text: string): number | null {
  const trimmed = text.trim().toLocaleLowerCase('tr');
  if (/^\d+$/.test(trimmed)) return Number(trimmed);
  const tokens = trimmed.match(new RegExp(NUMBER_WORD, 'gu'));
  if (!tokens || tokens.join('') !== trimmed.replace(/\s+/g, '')) return null;

  let total = 0;
  let current = 0;
  for (const token of tokens) {
    if (token === 'yüz') {
      total += (current === 0 ? 1 : current) * 100;
      current = 0;
    } else if (token in TENS) {
      current += TENS[token] ?? 0;
    } else {
      current += ONES[token] ?? 0;
    }
  }
  return total + current > 0 ? total + current : null;
}

interface DateMention {
  isoDate: string;
  start: number;
  end: number;
  /** What follows the date: "tarihinde", "tarihine kadar", "tarihli"... */
  after: string;
}

const NUMERIC_DATE = /(?<![\d/.])(\d{1,2})[/.](\d{1,2})[/.](\d{4})(?![\d/.]\d)/gu;
const NAMED_DATE = /(?<![\p{L}\p{N}])(\d{1,2})\s+(ocak|şubat|mart|nisan|mayıs|haziran|temmuz|ağustos|eylül|ekim|kasım|aralık)\s+(\d{4})(?![\p{N}])/giu;

function dateMentions(sentence: string): DateMention[] {
  const found: DateMention[] = [];
  for (const m of sentence.matchAll(NUMERIC_DATE)) {
    const date = iso(Number(m[3]), Number(m[2]), Number(m[1]));
    if (date && m.index !== undefined) {
      const end = m.index + m[0].length;
      found.push({ isoDate: date, start: m.index, end, after: sentence.slice(end, end + 60) });
    }
  }
  for (const m of sentence.matchAll(NAMED_DATE)) {
    const month = MONTHS[(m[2] ?? '').toLocaleLowerCase('tr')];
    const date = month ? iso(Number(m[3]), month, Number(m[1])) : null;
    if (date && m.index !== undefined) {
      const end = m.index + m[0].length;
      found.push({ isoDate: date, start: m.index, end, after: sentence.slice(end, end + 60) });
    }
  }
  return found.sort((a, b) => a.start - b.start);
}

/* -------------------------------------------------------------------------- */
/* Sentences                                                                  */
/* -------------------------------------------------------------------------- */

interface Sentence {
  text: string;
  start: number;
  end: number;
}

/** A line that opens a new article, clause or heading, whatever the line before it ended with. */
const OPENS_A_SENTENCE = /^\s*(?:\*\*)?(?:(?:GEÇİCİ\s+|EK\s+)?MADDE\s+\d+|\(\d+\)|[a-zçğıöşü]\)|[IVX]+\s*[-–.]|[A-ZÇĞİÖŞÜ][A-ZÇĞİÖŞÜ\s]{3,}$)/u;

/**
 * The text cut into sentences, keeping offsets into the original.
 *
 * A full stop ends a sentence only when a space and a capital, a parenthesis or
 * the end of the text follow it, so "1.1.2027" and "5. madde" stay whole.
 *
 * A line break ends one only when it plausibly does: the line before ends with
 * a full stop, a colon or a semicolon, or the next line opens an article or a
 * clause. Text taken from a PDF breaks lines wherever the page did - "bu
 * aşımların\n01.10.2026 tarihine kadar giderilmesine" is one sentence - and
 * cutting it there would quote half a sentence as if it were the whole rule.
 */
function sentences(text: string): Sentence[] {
  const out: Sentence[] = [];
  let start = 0;
  const push = (end: number) => {
    const raw = text.slice(start, end);
    const lead = raw.length - raw.trimStart().length;
    const trimmed = raw.trim();
    if (trimmed.length > 0) out.push({ text: trimmed, start: start + lead, end: start + lead + trimmed.length });
  };

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '\n') {
      const before = text.slice(start, i).trimEnd();
      const nextLine = text.slice(i + 1, text.indexOf('\n', i + 1) === -1 ? text.length : text.indexOf('\n', i + 1));
      if (before.length === 0 || /[.:;!?]$/u.test(before) || OPENS_A_SENTENCE.test(nextLine) || nextLine.trim().length === 0) {
        push(i);
        start = i + 1;
      }
    } else if (ch === '.' && (i + 1 === text.length || /^\s+(?:[\p{Lu}(*]|$)/u.test(text.slice(i + 1, i + 4)))) {
      push(i + 1);
      start = i + 1;
    }
  }
  push(text.length);
  return out;
}

/**
 * Article and clause markers are the address of a sentence, not part of what it
 * says - including the bold markers our own text extraction leaves around a
 * heading ("**MADDE 3-** Bu Karar...").
 */
const LEADING_MARKERS = /^(?:\*\*)?(?:(?:GEÇİCİ\s+|EK\s+)?MADDE\s+\d+\s*[–—-]\s*)?(?:\*\*\s*)?(?:\(\d+\)\s*)?(?:[a-zçğıöşü]\)\s*)?/u;
/** The same, less the clause letter: a list of clauses is quoted as the list it is. */
const ARTICLE_MARKERS = /^(?:\*\*)?(?:(?:GEÇİCİ\s+|EK\s+)?MADDE\s+\d+\s*[–—-]\s*)?(?:\*\*\s*)?(?:\(\d+\)\s*)?/u;
const MAX_QUOTE = 500;
const MIN_QUOTE = 15;

/** The quote for a sentence: markers dropped, long sentences cut around the part that set the date. */
function quoteFor(
  sentence: Sentence,
  focusStart: number,
  focusEnd: number,
  markers: RegExp = LEADING_MARKERS,
): { start: number; end: number } | null {
  // An amending article quotes the text it inserts; the opening quotation mark
  // comes before the article's own marker, so it goes first.
  const opening = /^["“‘']*/u.exec(sentence.text)?.[0].length ?? 0;
  const marker = markers.exec(sentence.text.slice(opening))?.[0].length ?? 0;
  let start = sentence.start + opening + marker;
  let end = sentence.end;

  if (end - start > MAX_QUOTE) {
    const absFocusStart = sentence.start + focusStart;
    const absFocusEnd = sentence.start + focusEnd;
    const room = Math.max(0, Math.floor((MAX_QUOTE - (absFocusEnd - absFocusStart)) / 2));
    const windowStart = Math.max(start, absFocusStart - room);
    const windowEnd = Math.min(end, absFocusEnd + room);
    // Cut on a space, not through a word: a quote that begins "umluları için"
    // reads as damage, and a lawyer checking it against the source should find
    // whole words at both ends.
    start = windowStart === start ? start : nextWordStart(windowStart, sentence);
    end = windowEnd === end ? end : previousWordEnd(windowEnd, sentence);
  }

  // And the closing one belongs to the amendment, not to the sentence.
  const at = (offset: number) => sentence.text[offset - sentence.start] ?? '';
  while (end > start && /["“”’']/u.test(at(end - 1))) end -= 1;
  while (start < end && /["“”‘']/u.test(at(start))) start += 1;

  return end - start >= MIN_QUOTE ? { start, end } : null;
}

/** The first offset at or after `at` that begins a word, within the sentence. */
function nextWordStart(at: number, sentence: Sentence): number {
  const text = sentence.text;
  const relative = at - sentence.start;
  if (relative <= 0) return sentence.start;
  if (/\s/u.test(text[relative - 1] ?? ' ')) return at;
  const space = text.slice(relative).search(/\s/u);
  return space === -1 ? at : at + space + 1;
}

/** The last offset at or before `at` that ends a word, within the sentence. */
function previousWordEnd(at: number, sentence: Sentence): number {
  const relative = at - sentence.start;
  if (relative >= sentence.text.length) return sentence.end;
  if (/\s/u.test(sentence.text[relative] ?? ' ')) return at;
  const space = sentence.text.slice(0, relative).search(/\s[^\s]*$/u);
  return space === -1 ? at : sentence.start + space;
}

/* -------------------------------------------------------------------------- */
/* The reader                                                                 */
/* -------------------------------------------------------------------------- */

const ENTERS_INTO_FORCE = /yürürlüğe\s+(?:gir(?:er|ecek|miştir)|konulur)/iu;
const PERIOD = `(\\d+|(?:${NUMBER_WORD}\\s*)+?)\\s*(?:\\(\\s*\\d+\\s*\\)\\s*)?(gün|ay|yıl)(?:lık\\s+süre)?`;

const AFTER_PUBLICATION_IN_FORCE = new RegExp(
  `yayım(?:ı|ından|landığı|lanmasından)\\s+(?:tarihinden\\s+)?(?:itibaren\\s+)?${PERIOD}\\s+sonra`,
  'iu',
);
// `tarihinde(?!n)`: "yayımı tarihinden itibaren altı ay sonra" is a period, not
// the day of publication - but "yayımı tarihinden itibaren yürürlüğe girer",
// with nothing counted in between, is that day. So is "yayımı tarihi
// itibarıyla", the form institutions use for their own procedures (measured:
// SGK's reimbursement procedure, 2026-09-15).
const ON_PUBLICATION =
  /yayım(?:ı|landığı)\s+(?:tarihinde(?!n)|tarihte|günü|tarihi\s+itibar[ıi](?:yla|yle|\s+ile)|tarihinden\s+itibaren(?=\s+yürürlüğe))/iu;

/**
 * Does the date give effect, or is it a date of something else the sentence
 * mentions? After "tarihinde" the words that put the instrument into force
 * follow directly, or the list of such days continues ("5 inci maddesi
 * 1/1/2027 tarihinde, diğer hükümleri yayımı tarihinde yürürlüğe girer"). A verb
 * in between - "tarihinde yapılan ilk oylamada", "tarihinde internet sayfasında
 * yayınlanan" - means the date belongs to that verb.
 *
 * "Retroactive" is the one form in which a day before publication is still a
 * day the instrument sets: "1/1/2026 tarihinden geçerli olmak üzere".
 */
const VALID_FROM = /^\s*tarihinden\s+(?:itibaren\s+)?geçerli\s+olmak\s+üzere/iu;
const APPLIES_FROM = /^\s*tarihinden\s+itibaren\s+uygulanmak\s+üzere/iu;
const ON_THE_DAY = /^\s*tarih(?:inde(?!n)|inden\s+itibaren)(?=\s*(?:[,;]|ve\s|yürürlüğe\s+(?:gir|konul)))/iu;

function givesEffect(after: string): 'forward' | 'retroactive' | null {
  if (VALID_FROM.test(after)) return 'retroactive';
  if (APPLIES_FROM.test(after) || ON_THE_DAY.test(after)) return 'forward';
  return null;
}

/**
 * An extension names two days: the one that no longer applies and the new one.
 * "31/7/2026 tarihine kadar ibraz edilmesi gereken raporların ibraz süresi
 * 31/8/2026 tarihine kadar uzatılmıştır" (GİB, measured) - the first is the
 * obligation as it stood, described by what was "required by" it, and putting it
 * on a calendar as a deadline says the opposite of the circular.
 */
const EXTENDS = /uzatıl/iu;
const AS_IT_STOOD = /^\s*tarihine\s+(?:kadar|dek)\s+(?:\S+\s+){0,3}?(?:gereken|öngörülen|tanınan|verilen)(?![\p{L}])/iu;

/** A clause of an enumerated article: "a) 5 inci maddesi 1/1/2027 tarihinde,". */
const CLAUSE_ITEM = /^(?:(?:[a-zçğıöşü]|\d+)\)|\(\d+\))/u;
const MAX_CLAUSES = 8;

/**
 * The sentence that enters an instrument into force, together with the clauses
 * that lead into it.
 *
 * An article that brings its parts into force on different days is written as
 * a list, one clause to a line, and only the last line carries the verb:
 *
 *   MADDE 14- (1) Bu Yönetmeliğin
 *   a) 4 üncü maddesinin üçüncü fıkrası ... 1/1/2027 tarihinde,
 *   b) Diğer hükümleri yayımı tarihinde,
 *   yürürlüğe girer.
 *
 * (Measured in BDDK's leverage ratio draft.) Read a line at a time, clause (a)
 * has a date and no verb and was never read as an entry into force - which is
 * the deferred date, the most valuable one on the calendar. The list is walked
 * back from the verb while each line before it is a clause ending in a comma,
 * and never across a blank line.
 */
function forceBlock(all: readonly Sentence[], index: number, text: string): { block: Sentence; list: boolean } {
  const sentence = all[index]!;
  if (!CLAUSE_ITEM.test(sentence.text) && !/^yürürlüğe/iu.test(sentence.text)) return { block: sentence, list: false };

  let first = index;
  while (first > 0 && index - first < MAX_CLAUSES) {
    const previous = all[first - 1]!;
    const between = text.slice(previous.end, all[first]!.start);
    if (/\n\s*\n/u.test(between) || !CLAUSE_ITEM.test(previous.text) || !/[,;]$/u.test(previous.text)) break;
    first -= 1;
  }
  if (first === index) return { block: sentence, list: false };

  const start = all[first]!.start;
  return { block: { text: text.slice(start, sentence.end), start, end: sentence.end }, list: true };
}
const FOLLOWING_MONTH = /yayımını\s+izleyen\s+ayın\s+(?:başında|ilk\s+gününde|birinci\s+gününde)/iu;
const FOLLOWING_YEAR = /yayımını\s+izleyen\s+(?:takvim\s+)?yılın\s+(?:başında|ilk\s+gününde|birinci\s+gününde)/iu;

const WITHIN_AFTER_EFFECTIVE = new RegExp(
  `yürürlüğe\\s+girdiği\\s+tarihten\\s+itibaren\\s+${PERIOD}\\s+(?:içinde|içerisinde)`,
  'iu',
);
const WITHIN_AFTER_PUBLICATION = new RegExp(
  `yayım(?:ı|ından)\\s+tarihinden\\s+itibaren\\s+${PERIOD}\\s+(?:içinde|içerisinde)`,
  'iu',
);

export function extractDeadlines(text: string, publishedOn: string | null): ExtractedDeadline[] {
  const items: ExtractedDeadline[] = [];
  const add = (
    kind: DeadlineKind,
    dueOn: string | null,
    basis: DeadlineBasis,
    sentence: Sentence,
    focus: { start: number; end: number },
    options: { retroactive?: boolean; markers?: RegExp } = {},
  ) => {
    if (!dueOn) return;
    // A day that had passed when the document appeared is one it recounts. Left
    // out here rather than afterwards, so a history day cannot become the
    // "sole" day a transition period is counted from.
    if (publishedOn && dueOn < publishedOn && !options.retroactive) return;
    const q = quoteFor(sentence, focus.start, focus.end, options.markers);
    if (!q) return;
    items.push({ kind, dueOn, basis, quote: text.slice(q.start, q.end), startOffset: q.start, endOffset: q.end });
  };

  const all = sentences(text);

  // 1. Entry into force.
  for (let index = 0; index < all.length; index += 1) {
    if (!ENTERS_INTO_FORCE.test(all[index]!.text)) continue;
    const { block: s, list } = forceBlock(all, index, text);
    const markers = list ? ARTICLE_MARKERS : LEADING_MARKERS;

    for (const d of dateMentions(s.text)) {
      // "31/12/2025 tarihli ve 33124 sayılı" names another instrument, and
      // "18.06.2026 tarihinde yapılan oylamada" names an event; only a date the
      // sentence puts into force is a date of this one.
      const effect = givesEffect(s.text.slice(d.end));
      if (effect) add('effective', d.isoDate, 'explicit_date', s, d, { retroactive: effect === 'retroactive', markers });
    }

    if (publishedOn) {
      // Both, independently: "5 inci maddesi yayımından altı ay sonra, diğer
      // hükümleri yayımı tarihinde yürürlüğe girer" sets two days.
      const relative = AFTER_PUBLICATION_IN_FORCE.exec(s.text);
      const amount = relative ? parseTurkishNumber(relative[1] ?? '') : null;
      if (relative && amount !== null) {
        add('effective', addPeriod(publishedOn, amount, relative[2] as 'gün' | 'ay' | 'yıl'), 'after_publication', s, {
          start: relative.index, end: relative.index + relative[0].length,
        }, { markers });
      }
      const onPublication = ON_PUBLICATION.exec(s.text);
      if (onPublication) {
        add('effective', publishedOn, 'publication_date', s, {
          start: onPublication.index, end: onPublication.index + onPublication[0].length,
        }, { markers });
      }

      const [py, pm] = parts(publishedOn);
      const month = FOLLOWING_MONTH.exec(s.text);
      if (month) {
        add('effective', iso(pm === 12 ? py + 1 : py, pm === 12 ? 1 : pm + 1, 1), 'following_period', s, {
          start: month.index, end: month.index + month[0].length,
        }, { markers });
      }
      const year = FOLLOWING_YEAR.exec(s.text);
      if (year) {
        add('effective', iso(py + 1, 1, 1), 'following_period', s, { start: year.index, end: year.index + year[0].length }, { markers });
      }
    }
  }

  // A period counted "from the day this enters into force" has one answer only
  // when the instrument enters into force on one day.
  const effectiveDays = [...new Set(items.filter((i) => i.kind === 'effective').map((i) => i.dueOn))];
  const soleEffectiveDay = effectiveDays.length === 1 ? effectiveDays[0] : null;

  // 2. Things to be done by a date.
  for (const s of all) {
    const extending = EXTENDS.test(s.text);
    for (const d of dateMentions(s.text)) {
      if (!/^\s*tarihine\s+(?:kadar|dek)/iu.test(d.after)) continue;
      if (extending && AS_IT_STOOD.test(s.text.slice(d.end))) continue;
      add('deadline', d.isoDate, 'explicit_date', s, d);
    }

    const fromEffective = WITHIN_AFTER_EFFECTIVE.exec(s.text);
    const effAmount = fromEffective ? parseTurkishNumber(fromEffective[1] ?? '') : null;
    if (fromEffective && effAmount !== null && soleEffectiveDay) {
      add('deadline', addPeriod(soleEffectiveDay, effAmount, fromEffective[2] as 'gün' | 'ay' | 'yıl'), 'after_effective', s, {
        start: fromEffective.index, end: fromEffective.index + fromEffective[0].length,
      });
    }

    const fromPublication = WITHIN_AFTER_PUBLICATION.exec(s.text);
    const pubAmount = fromPublication ? parseTurkishNumber(fromPublication[1] ?? '') : null;
    if (fromPublication && pubAmount !== null && publishedOn) {
      add('deadline', addPeriod(publishedOn, pubAmount, fromPublication[2] as 'gün' | 'ay' | 'yıl'), 'after_publication', s, {
        start: fromPublication.index, end: fromPublication.index + fromPublication[0].length,
      });
    }
  }

  // One item per date per sentence, whichever rule reached it first.
  const seen = new Set<string>();
  return items
    .filter((item) => {
      const key = `${item.kind}|${item.dueOn}|${item.startOffset}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => a.dueOn.localeCompare(b.dueOn) || a.startOffset - b.startOffset);
}

/**
 * Which of a document's stored dates a newer reader still finds, judged from
 * the sentences kept for them after the document's own text was dropped.
 *
 * The retention sweep empties an archived document's body but keeps each
 * calendar entry's sentence, so the entry keeps its evidence. That evidence is
 * also all a newer reader has to go on once the text is gone: it reads the kept
 * sentences, in their order, and a date it no longer finds there leaves the
 * calendar. It cannot add one - a new date would need the text around it - so
 * this only ever narrows. Without it, a corrected reader would fix every
 * calendar except the entries of documents old enough to have been archived.
 */
export function stillFound(
  kept: readonly { kind: DeadlineKind; dueOn: string; quote: string }[],
  publishedOn: string | null,
): boolean[] {
  // A blank line between sentences: the reader never joins across one.
  const text = [...new Set(kept.map((k) => k.quote))].join('\n\n');
  const found = new Set(extractDeadlines(text, publishedOn).map((i) => `${i.kind}|${i.dueOn}`));
  return kept.map((k) => found.has(`${k.kind}|${k.dueOn}`));
}
