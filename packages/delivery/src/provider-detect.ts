import { promises as dns } from 'node:dns';
import type { SmtpSecurity } from './smtp.js';

/**
 * Which provider an address lives at, so a lawyer is never asked the question.
 *
 * "Which provider do you use?" is the question the old form opened with, and it
 * is the one a lawyer at `avukat@buro.av.tr` cannot answer: the address is on
 * their own domain, and whether the mail behind it is Google Workspace,
 * Microsoft 365, Yandex or a cPanel box at Natro was decided by whoever set the
 * domain up, years ago. The domain's MX records answer it in one lookup.
 *
 * Two answers are possible without any lookup at all - the public mail domains,
 * `gmail.com` and friends - and those never leave this function. Everything else
 * is one MX query and, for a domain on hosting, one A query per server name we
 * are about to suggest, so that the panel does not offer `mail.buro.av.tr` when
 * no such name exists.
 *
 * What comes back is a suggestion, not a setting: the panel tries the
 * candidates in order with the password the firm types, and the route that saves
 * a mailbox still tests whatever was chosen.
 */

export interface SmtpCandidate {
  host: string;
  port: number;
  security: SmtpSecurity;
}

export interface DetectedProvider {
  /** An id from `SMTP_PROVIDER_PRESETS`. `hosting` when the MX is nobody we know. */
  presetId: string;
  /** Where the answer came from; `guess` means DNS told us nothing useful. */
  via: 'address' | 'mx' | 'guess';
  /** In the order worth trying. Never empty for a known provider. */
  candidates: SmtpCandidate[];
  /**
   * The provider no longer accepts a password over SMTP at all - not the
   * account's, not an app password - so no amount of help makes it connect.
   *
   * Outlook.com and Hotmail personal accounts, since Microsoft turned basic
   * authentication off for them: the server answers "5.7.139 basic
   * authentication is disabled". Said before the firm goes looking for a
   * password that does not exist, rather than after it has found the wrong one.
   */
  passwordLoginClosed?: true;
}

export interface DetectOptions {
  /** Injected in tests: nothing here may depend on live DNS. */
  resolveMx?: (domain: string) => Promise<{ exchange: string; priority: number }[]>;
  resolveHost?: (host: string) => Promise<string[]>;
}

/** Microsoft's consumer domains. Microsoft 365 on a firm's own domain is not this. */
const MICROSOFT_PERSONAL = new Set([
  'outlook.com',
  'outlook.com.tr',
  'hotmail.com',
  'hotmail.com.tr',
  'live.com',
  'msn.com',
]);

const PUBLIC_DOMAINS: Record<string, string> = {
  'gmail.com': 'google',
  'googlemail.com': 'google',
  'yandex.com': 'yandex',
  'yandex.com.tr': 'yandex',
  'yandex.ru': 'yandex',
  'icloud.com': 'icloud',
  'me.com': 'icloud',
  'mac.com': 'icloud',
  'yahoo.com': 'yahoo',
  'ymail.com': 'yahoo',
  'zoho.com': 'zoho',
  'zohomail.com': 'zoho',
  'zohomail.eu': 'zoho',
};

/**
 * MX suffixes of the providers with a preset.
 *
 * Zoho is the one where the MX also says which server to send through: a firm in
 * Zoho's EU data centre has `mx.zoho.eu`, and `smtp.zoho.com` refuses its login.
 */
const MX_RULES: { suffix: RegExp; presetId: string; host?: string }[] = [
  { suffix: /(^|\.)(google\.com|googlemail\.com)$/, presetId: 'google' },
  { suffix: /(^|\.)(outlook\.com|office365\.us)$/, presetId: 'microsoft' },
  { suffix: /(^|\.)(yandex\.net|yandex\.ru)$/, presetId: 'yandex' },
  { suffix: /(^|\.)zoho\.eu$/, presetId: 'zoho', host: 'smtp.zoho.eu' },
  { suffix: /(^|\.)zoho\.(com|in|com\.au)$/, presetId: 'zoho', host: 'smtp.zoho.com' },
  { suffix: /(^|\.)icloud\.com$/, presetId: 'icloud' },
  { suffix: /(^|\.)yahoodns\.net$/, presetId: 'yahoo' },
];

const KNOWN: Record<string, SmtpCandidate> = {
  google: { host: 'smtp.gmail.com', port: 465, security: 'tls' },
  microsoft: { host: 'smtp.office365.com', port: 587, security: 'starttls' },
  yandex: { host: 'smtp.yandex.com.tr', port: 465, security: 'tls' },
  zoho: { host: 'smtp.zoho.eu', port: 465, security: 'tls' },
  icloud: { host: 'smtp.mail.me.com', port: 587, security: 'starttls' },
  yahoo: { host: 'smtp.mail.yahoo.com', port: 465, security: 'tls' },
};

function canonical(host: string): string {
  return host.trim().toLowerCase().replace(/\.$/, '');
}

export function domainOf(address: string): string | null {
  const at = address.lastIndexOf('@');
  if (at < 1) return null;
  const domain = canonical(address.slice(at + 1));
  return /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(domain) ? domain : null;
}

export async function detectMailProvider(
  address: string,
  options: DetectOptions = {},
): Promise<DetectedProvider | null> {
  const domain = domainOf(address);
  if (!domain) return null;

  if (MICROSOFT_PERSONAL.has(domain)) {
    return { presetId: 'microsoft', via: 'address', candidates: [], passwordLoginClosed: true };
  }

  const known = PUBLIC_DOMAINS[domain];
  if (known) return { presetId: known, via: 'address', candidates: [KNOWN[known] as SmtpCandidate] };

  const resolveMx = options.resolveMx ?? ((name: string) => dns.resolveMx(name));
  const resolveHost = options.resolveHost ?? ((name: string) => dns.resolve4(name));

  let exchanges: string[] = [];
  try {
    const records = await resolveMx(domain);
    exchanges = records
      .slice()
      .sort((a, b) => a.priority - b.priority)
      .map((record) => canonical(record.exchange))
      .filter(Boolean);
  } catch {
    // No MX, or the resolver failed. Either way the firm's hosting is the best
    // guess, and the candidate check below still drops names that do not exist.
  }

  for (const exchange of exchanges) {
    for (const rule of MX_RULES) {
      if (rule.suffix.test(exchange)) {
        const base = KNOWN[rule.presetId] as SmtpCandidate;
        return {
          presetId: rule.presetId,
          via: 'mx',
          candidates: [rule.host ? { ...base, host: rule.host } : base],
        };
      }
    }
  }

  // Hosting. cPanel and Plesk both answer on `mail.<domain>`; failing that, the
  // server the MX names is very often the same box that accepts submission.
  // Each name is offered with implicit TLS first and STARTTLS second, which is
  // the order the hosting panels themselves list them in.
  const names = [...new Set([`mail.${domain}`, ...exchanges.slice(0, 1)])];
  const existing: string[] = [];
  for (const name of names) {
    try {
      const addresses = await resolveHost(name);
      if (addresses.length > 0) existing.push(name);
    } catch {
      // Not there. Offering it would cost the firm one rate-limited attempt
      // and an error that names DNS.
    }
  }

  return {
    presetId: 'hosting',
    via: exchanges.length > 0 ? 'mx' : 'guess',
    candidates: existing.flatMap((host) => [
      { host, port: 465, security: 'tls' as const },
      { host, port: 587, security: 'starttls' as const },
    ]),
  };
}
