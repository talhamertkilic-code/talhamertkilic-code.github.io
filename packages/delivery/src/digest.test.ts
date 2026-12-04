import { describe, expect, it } from 'vitest';
import { escapeHtml, renderDigest, safeHref, type DigestEntry, type DigestInput } from './digest.js';

const entry: DigestEntry = {
  title: 'Ödeme Hizmetleri Yönetmeliğinde Değişiklik',
  bodyTr: 'Elektronik para kuruluşları için asgari sermaye tutarı artırıldı.',
  sourceNameTr: 'Resmî Gazete',
  sourceUrl: 'https://www.resmigazete.gov.tr/eskiler/2026/09/20260904-3.htm',
  officialRef: '33360',
  publishedAt: new Date('2026-09-04T06:00:00+03:00'),
};

function render(over: Partial<DigestInput> = {}) {
  return renderDigest({
    entries: [entry],
    unsubscribeUrl: 'https://mevzudar.example/abonelik/tok',
    now: new Date('2026-09-08T09:00:00+03:00'),
    ...over,
  });
}

describe('escaping', () => {
  /**
   * The summary is model output and the title came off a scraped page. Neither
   * is trusted markup, and an unescaped angle bracket here is script running in
   * a client's mail client, delivered by their own lawyer.
   */
  it('escapes markup in a summary rather than rendering it', () => {
    const { htmlBody } = render({
      entries: [{ ...entry, bodyTr: 'Risk: <script>alert(1)</script> ve "tırnak"' }],
    });
    expect(htmlBody).not.toContain('<script>');
    expect(htmlBody).toContain('&lt;script&gt;');
  });

  it('escapes markup in a title', () => {
    const { htmlBody } = render({ entries: [{ ...entry, title: '<img src=x onerror=alert(1)>' }] });
    expect(htmlBody).not.toContain('<img');
    expect(htmlBody).toContain('&lt;img');
  });

  it('puts only a real colour into a style attribute', () => {
    expect(render({ brandColor: '#1f4e79' }).htmlBody).toContain('border-top:3px solid #1f4e79');
    const hostile = render({ brandColor: 'red;background:url(https://x.test/p)' }).htmlBody;
    expect(hostile).not.toContain('url(');
    expect(hostile).not.toContain('border-top:3px');
  });

  it('handles the ampersand-first ordering, so escaping is not applied twice', () => {
    expect(escapeHtml('a & <b>')).toBe('a &amp; &lt;b&gt;');
  });
});

describe('links', () => {
  /**
   * A javascript: URL in an href is the same problem as unescaped markup
   * arriving through a different door.
   */
  it('refuses a javascript: source URL', () => {
    const { htmlBody } = render({
      entries: [{ ...entry, sourceUrl: 'javascript:alert(1)' }],
    });
    expect(htmlBody).not.toContain('javascript:');
    expect(htmlBody).toContain('href="#"');
  });

  it('refuses a data: URL', () => {
    expect(safeHref('data:text/html,<script>x</script>')).toBe('#');
  });

  it('keeps an ordinary https link', () => {
    expect(safeHref('https://www.resmigazete.gov.tr/x')).toBe('https://www.resmigazete.gov.tr/x');
  });

  it('treats an unparseable string as not a URL', () => {
    expect(safeHref('not a url')).toBe('#');
  });
});

describe('the subject line', () => {
  it('names the instrument when there is only one', () => {
    expect(render().subjectTr).toBe('Ödeme Hizmetleri Yönetmeliğinde Değişiklik');
  });

  it('counts them when there are several, with the date in Turkish', () => {
    const { subjectTr } = render({ entries: [entry, entry, entry] });
    expect(subjectTr).toBe('3 mevzuat değişikliği — 8 Eylül 2026');
  });

  it('marks a critical item so it reads as urgent in a full inbox', () => {
    expect(render({ entries: [{ ...entry, isCritical: true }] }).subjectTr).toMatch(/^Acil: /);
  });
});

describe('the body', () => {
  /**
   * The same opening for everybody, because no name is held for a client any
   * more. A firm that wants a personal greeting writes one into the summary,
   * where it is their sentence rather than a field we made a client hand over.
   */
  it('greets without a name, because there is no name to greet with', () => {
    expect(render().textBody).toContain('Merhaba,');
  });

  /**
   * A client who cannot check the source in one click stops trusting the
   * summary, and a lawyer who is asked "where did you get this?" needs the
   * answer to be in the email they sent.
   */
  it('carries the citable source, the issue number and the publication date', () => {
    const { textBody, htmlBody } = render();
    expect(textBody).toContain('https://www.resmigazete.gov.tr/eskiler/2026/09/20260904-3.htm');
    expect(textBody).toContain('Sayı 33360');
    expect(textBody).toContain('4 Eylül 2026');
    expect(htmlBody).toContain('Resmî metni görüntüle');
  });

  /**
   * The plain-text part is not a fallback: it is what a screen reader reads,
   * what a watch shows, and what a spam filter scores.
   */
  it('writes a real plain-text part rather than stripped HTML', () => {
    const { textBody } = render();
    expect(textBody).not.toContain('<');
    expect(textBody).toContain('Elektronik para kuruluşları için asgari sermaye tutarı artırıldı.');
  });

  it('numbers several items so the reader can see how many there are', () => {
    const { textBody } = render({ entries: [entry, { ...entry, title: 'İkinci' }] });
    expect(textBody).toContain('1. Ödeme Hizmetleri Yönetmeliğinde Değişiklik');
    expect(textBody).toContain('2. İkinci');
  });

  it('keeps paragraph breaks in the summary', () => {
    const { htmlBody } = render({ entries: [{ ...entry, bodyTr: 'Birinci.\n\nİkinci.' }] });
    expect(htmlBody).toContain('<p style="margin:0 0 12px">Birinci.</p>');
    expect(htmlBody).toContain('<p style="margin:0 0 12px">İkinci.</p>');
  });

  it('always offers the way out, in both parts', () => {
    const { textBody, htmlBody } = render();
    expect(textBody).toContain('https://mevzudar.example/abonelik/tok');
    expect(htmlBody).toContain('href="https://mevzudar.example/abonelik/tok"');
  });
});

describe('the KVKK privacy notice', () => {
  /**
   * The duty to inform is the controller's, and the controller is the firm - so
   * the notice is theirs and this is the slot that puts it in front of the
   * client. A message that names its sender and offers no route to "what do you
   * hold about me" produces the complaint rather than the trust.
   */
  it('links the notice in both parts when the firm has one', () => {
    const { textBody, htmlBody } = render({
      privacyNoticeUrl: 'https://buro.av.tr/kvkk-aydinlatma',
    });
    expect(textBody).toContain('https://buro.av.tr/kvkk-aydinlatma');
    expect(htmlBody).toContain('href="https://buro.av.tr/kvkk-aydinlatma"');
    expect(htmlBody).toContain('aydınlatma metnini');
  });

  /**
   * Optional rather than mandatory: a firm may discharge the duty another way,
   * and refusing to send without a URL would substitute our judgement for the
   * controller's on a question that is legally theirs.
   */
  it('says nothing about it when the firm has not set one', () => {
    const { textBody, htmlBody } = render({ privacyNoticeUrl: null });
    expect(textBody).not.toContain('Kişisel verilerinizin işlenmesi');
    expect(htmlBody).not.toContain('aydınlatma');
  });

  it('refuses a javascript: notice URL, like every other link', () => {
    const { htmlBody } = render({ privacyNoticeUrl: 'javascript:alert(1)' });
    expect(htmlBody).not.toContain('javascript:');
  });
});

/**
 * A client who reads English receives the English the lawyer approved - and
 * nothing that was not approved. An entry approved before the client read
 * English has no English, and is shown in Turkish under a sentence saying so.
 */
describe('the digest in English', () => {
  const english: DigestEntry = {
    ...entry,
    translatedSubject: 'Liveness verification now mandatory for remote onboarding',
    translatedBody: 'Remote onboarding now requires liveness verification.\n\nIn force from 1 January 2027.',
  };

  it('leads with the English subject and keeps the official Turkish title, labelled', () => {
    const { subjectTr, textBody, htmlBody } = render({ language: 'en', entries: [english] });
    expect(subjectTr).toBe('Liveness verification now mandatory for remote onboarding');
    expect(textBody).toContain(`Official title (Turkish): ${entry.title}`);
    expect(textBody).toContain('In force from 1 January 2027.');
    expect(htmlBody).toContain('lang="en"');
    expect(htmlBody).toContain('View the official text');
  });

  it('shows an entry approved without English in Turkish, and says so', () => {
    const { textBody } = render({ language: 'en', entries: [english, { ...entry, title: 'Başka bir yönetmelik' }] });
    expect(textBody).toContain('An English version of this update was not prepared. The Turkish text follows.');
    expect(textBody).toContain(entry.bodyTr.trim());
  });

  it('counts several entries in English and keeps the opt-out', () => {
    const { subjectTr, textBody } = render({
      language: 'en',
      entries: [english, english],
      now: new Date('2026-09-14T09:00:00Z'),
    });
    expect(subjectTr).toBe('2 regulatory updates — 14 September 2026');
    expect(textBody).toContain('To stop receiving these updates');
  });

  it('escapes English text like any other model output', () => {
    const { htmlBody } = render({ language: 'en', entries: [{ ...english, translatedBody: '<img src=x onerror=alert(1)>' }] });
    expect(htmlBody).not.toContain('<img');
  });
});

/** German is the same letter in German: the approved German, or Turkish that says so. */
describe('the digest in German', () => {
  const german: DigestEntry = {
    ...entry,
    translatedSubject: 'Lebenderkennung beim Fernonboarding jetzt verpflichtend',
    translatedBody: 'Das Fernonboarding erfordert nun eine Lebenderkennung.\n\nIn Kraft ab 1. Januar 2027.',
  };

  it('leads with the German subject and keeps the official Turkish title, labelled', () => {
    const { subjectTr, textBody, htmlBody } = render({ language: 'de', entries: [german] });
    expect(subjectTr).toBe('Lebenderkennung beim Fernonboarding jetzt verpflichtend');
    expect(textBody.startsWith('Guten Tag,')).toBe(true);
    expect(textBody).toContain(`Amtlicher Titel (Türkisch): ${entry.title}`);
    expect(textBody).toContain('In Kraft ab 1. Januar 2027.');
    expect(htmlBody).toContain('lang="de"');
    expect(htmlBody).toContain('Amtlichen Text ansehen');
  });

  it('shows an entry approved without German in Turkish, and says so', () => {
    const { textBody } = render({ language: 'de', entries: [german, { ...entry, title: 'Başka bir yönetmelik' }] });
    expect(textBody).toContain('Eine deutsche Fassung dieser Mitteilung wurde nicht erstellt.');
    expect(textBody).toContain(entry.bodyTr.trim());
  });

  it('counts, dates and marks urgency in German, and keeps the opt-out', () => {
    const { subjectTr, textBody, htmlBody } = render({
      language: 'de',
      entries: [german, { ...german, isCritical: true }],
      now: new Date('2026-09-14T09:00:00Z'),
    });
    expect(subjectTr).toBe('Dringend: 2 Rechtsänderungen — 14. September 2026');
    expect(textBody).toContain('mit einem Klick abbestellen');
    expect(htmlBody).toContain('DRINGEND');
  });

  it('says "this week" in German for a weekly compilation', () => {
    const out = render({ language: 'de', cadence: 'weekly', now: new Date('2026-09-08T09:00:00Z') });
    expect(out.subjectTr).toBe('Rechtsänderungen dieser Woche — 8. September 2026');
    expect(out.textBody).toContain('eine Rechtsänderung aus dieser Woche');
  });

  it('escapes German text like any other model output', () => {
    const { htmlBody } = render({ language: 'de', entries: [{ ...german, translatedBody: '<img src=x onerror=alert(1)>' }] });
    expect(htmlBody).not.toContain('<img');
  });
});

describe('a weekly compilation', () => {
  const weekly = (over: Partial<DigestInput> = {}) => render({ cadence: 'weekly', ...over });

  it('says "this week" in the subject and the opening, even for one item', () => {
    const out = weekly();
    expect(out.subjectTr).toBe('Bu haftanın mevzuat değişiklikleri — 8 Eylül 2026');
    expect(out.textBody).toContain('Bu hafta sizi ilgilendirdiğini düşündüğümüz bir mevzuat değişikliğini');
  });

  it('keeps "Acil" in front when one of the week’s items is critical', () => {
    expect(weekly({ entries: [entry, { ...entry, isCritical: true }] }).subjectTr).toMatch(/^Acil: Bu haftanın/);
  });

  it('reads as this week in English too', () => {
    const out = weekly({ language: 'en' });
    expect(out.subjectTr).toBe("This week's regulatory updates — 8 September 2026");
    expect(out.textBody).toContain('a regulatory change this week');
  });

  it('holds no signature: the letter names nobody we store', () => {
    const { htmlBody, textBody } = render({ brandColor: '#1f4e79' });
    expect(htmlBody).not.toContain('white-space:pre-line');
    expect(textBody.split('\n').at(-1)).toContain('abonelik/tok');
  });
});
