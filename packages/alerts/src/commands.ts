/**
 * What an operator may tell the bot to do.
 *
 * Alerts have always been one-way: the system says something broke and the
 * person reaches for a terminal. That terminal is the problem - the answer to
 * "when did the robots last crawl" should not require an SSH session, and the
 * answer to "this source failed, try it again" should not require one either.
 *
 * So the channel becomes two-way, and the design question is what that costs.
 * A bot that can be told anything is a bot that can be told anything by whoever
 * finds it, and this one can reach government websites in our name. Two rules
 * hold the line:
 *
 *   1. The command set is closed. Not a shell, not a URL fetcher - four verbs,
 *      parsed here, with no free-text path to anything else.
 *   2. `/tara` names a source, never an address. Sources live in the `sources`
 *      table with an adapter, a robots decision, a domain budget and a measured
 *      publication window (CLAUDE.md). "Fetch me example.com" would put an
 *      unidentified, unbudgeted, robots-unchecked request on our single
 *      reverse-DNS'd egress IP, which is the one thing we promise institutions
 *      we will never do.
 *
 * What `/tara` does bypass is the *schedule*, and only that: a human asking at
 * 3am has overridden the question of when, which is theirs to override. Every
 * other promise - one request at a time per domain, five seconds apart,
 * robots.txt, the daily budget, the identity headers - is enforced downstream in
 * `packages/fetcher` and cannot be reached from here.
 *
 * Authorisation is not in this file: it is the chat id check at the call site,
 * because a parser that also decides who may speak is a parser somebody will
 * reuse without the check.
 */

export type OperatorCommand =
  /** How is the system doing right now. */
  | { kind: 'status' }
  /** Every source: when it was last read, and what it last produced. */
  | { kind: 'sources' }
  /** Crawl this source now, out of turn. */
  | { kind: 'crawl'; sourceKey: string }
  /** What can I say to you. */
  | { kind: 'help' }
  /** Text addressed to the bot that is not a command we know. */
  | { kind: 'unknown'; said: string };

/**
 * Parse one message.
 *
 * Returns null for anything that is not addressed to us at all - an empty
 * message, a photo, chatter in a group - so the caller can ignore it silently.
 * `unknown` is different and deliberate: it means somebody typed a slash command
 * we do not have, and answering that with the list is more useful than silence.
 */
export function parseCommand(text: string | undefined | null): OperatorCommand | null {
  if (typeof text !== 'string') return null;
  const trimmed = text.trim();
  if (trimmed.length === 0) return null;
  if (!trimmed.startsWith('/')) return null;

  // Telegram appends @botname to commands in groups: `/durum@mevzudar_bot`.
  const [rawVerb = '', ...rest] = trimmed.slice(1).split(/\s+/);
  const verb = (rawVerb.split('@')[0] ?? '').toLowerCase();

  switch (verb) {
    case 'durum':
    case 'status':
      return { kind: 'status' };

    case 'kaynaklar':
    case 'sources':
      return { kind: 'sources' };

    case 'tara':
    case 'crawl': {
      const argument = rest.join(' ').trim();
      // A key, not an address. The reply says why, which is the only place the
      // person will ever read the reason.
      if (argument.length === 0) return { kind: 'unknown', said: trimmed };
      return { kind: 'crawl', sourceKey: normaliseKey(argument) };
    }

    case 'yardim':
    case 'yardım':
    case 'help':
    case 'start':
      return { kind: 'help' };

    default:
      return { kind: 'unknown', said: trimmed };
  }
}

/**
 * `Resmî Gazete`, `resmi gazete` and `RESMI-GAZETE` all mean `resmi-gazete`.
 *
 * Typed on a phone, at speed, probably one-handed. Turkish dotted capitals fold
 * through `toLocaleLowerCase('tr')` - `İ` becomes `i` rather than `i̇` - and the
 * accented letters a catalogue key never has are folded to the ones it does.
 */
export function normaliseKey(raw: string): string {
  return raw
    .toLocaleLowerCase('tr')
    .replace(/[a-zçğıioöşüâîû]/g, (ch) => FOLD[ch] ?? ch)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * Turkish letters a catalogue key never has, folded to the ones it does.
 *
 * `ı` is the one that matters and the one that is easy to miss: Turkish
 * lowercases `I` to the dotless `ı`, so `RESMI GAZETE` arrives as `resmı gazete`
 * and a fold that only knew about `ş` and `ğ` would strip the letter out
 * entirely - `yargıtay` became `yarg-tay`, which matches nothing.
 */
const FOLD: Record<string, string> = {
  'ı': 'i',
  'î': 'i',
  'â': 'a',
  'û': 'u',
  'ç': 'c',
  'ğ': 'g',
  'ö': 'o',
  'ş': 's',
  'ü': 'u',
};

export const HELP_TR = [
  'Mevzudar — operatör komutları',
  '',
  '/durum — sistem çalışıyor mu, en son ne zaman tarandı, kuyruklarda ne var',
  '/kaynaklar — her kaynak: en son ne zaman okundu, en son ne üretti',
  '/tara <kaynak> — o kaynağı sıradan çıkarıp şimdi tara (örn: /tara resmi-gazete)',
  '/yardim — bu liste',
  '',
  'Not: /tara bir kaynak adı alır, bir adres değil. Yalnızca katalogdaki kaynaklar',
  'taranır — her birinin robots kararı, alan adı bütçesi ve kimliği vardır. Serbest',
  'bir adres çekmek, kurumlara vermediğimiz tek sözü bozardı.',
].join('\n');
