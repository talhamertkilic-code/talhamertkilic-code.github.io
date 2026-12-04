import { describe, expect, it } from 'vitest';
import {
  buildTranslationSystemPrompt,
  buildTranslationUserPrompt,
  translateSummary,
  translationDrift,
} from './translate.js';

const TR = {
  subjectTr: 'Uzaktan kimlik tespitinde canlılık doğrulaması zorunlu',
  bodyTr:
    'Ödeme kuruluşlarında uzaktan müşteri kabulü için canlılık doğrulaması zorunlu hâle geldi. Yürürlük 01.01.2027. ' +
    'Geçiş süresi altı ay; idari para cezası 256.357 TL’ye kadar. Kurum otuz gün içinde bildirim ister.',
  documentTitle: 'Ödeme Hizmetleri Yönetmeliğinde Değişiklik',
  sourceNameTr: 'Resmî Gazete',
};

describe('what a translation may not change', () => {
  it('accepts dates, amounts and written-out periods carried over faithfully', () => {
    const english =
      'Liveness verification is now mandatory for remote onboarding. In force from 1 January 2027. ' +
      'Transition period: six months; administrative fines of up to TRY 256,357. Notice is required within 30 days.';
    expect(translationDrift(`${TR.subjectTr}\n${TR.bodyTr}`, english)).toEqual([]);
  });

  it('refuses a moved date and a changed amount', () => {
    const english = 'In force from 1 July 2027. Fines of up to TRY 265,357.';
    expect(translationDrift(TR.bodyTr, english)).toEqual(['2027-07-01', '265357']);
  });

  it('refuses a period the Turkish never gave', () => {
    expect(translationDrift(TR.bodyTr, 'Notice is required within 60 days.')).toEqual(['60']);
  });

  it('leaves small prose numbers alone', () => {
    expect(translationDrift('İki taraf da imzalar.', 'Both of the 2 parties sign.')).toEqual([]);
  });
});

describe('German', () => {
  it('reads German dates and German number format, which is the Turkish one', () => {
    const german =
      'Die Lebenderkennung ist für das Fernonboarding nun verpflichtend. In Kraft ab 1. Januar 2027. ' +
      'Übergangsfrist: sechs Monate; Verwaltungsbußgeld bis zu 256.357 TRY. Die Meldung ist innerhalb von 30 Tagen erforderlich.';
    expect(translationDrift(`${TR.subjectTr}\n${TR.bodyTr}`, german, 'de')).toEqual([]);
  });

  it('refuses a moved date and a changed amount in German too', () => {
    expect(translationDrift(TR.bodyTr, 'In Kraft ab 1. Juli 2027. Bußgeld bis zu 265.357 TRY.', 'de')).toEqual([
      '2027-07-01',
      '265357',
    ]);
    // Numeric dates are read the same way on both sides.
    expect(translationDrift(TR.bodyTr, 'In Kraft ab 01.02.2027.', 'de')).toEqual(['2027-02-01']);
  });

  it('asks for German, formally, with its own glossary', () => {
    const system = buildTranslationSystemPrompt('de');
    expect(system).toContain('into German');
    expect(system).toContain('BDDK → Bankenregulierungs- und Aufsichtsbehörde (BDDK)');
    expect(system).toContain('"1. Januar 2027"');
    expect(system).toContain('Add no explanation');
    // The English prompt is untouched: its translations stay valid under t1.
    expect(buildTranslationSystemPrompt('en')).toBe(buildTranslationSystemPrompt());
    expect(buildTranslationSystemPrompt()).not.toContain('German');
  });
});

describe('the prompt', () => {
  it('names the institutions one way, and forbids additions', () => {
    const system = buildTranslationSystemPrompt();
    expect(system).toContain('BDDK → Banking Regulation and Supervision Agency (BRSA)');
    expect(system).toContain('Add no explanation');
  });

  it('sends the summary and the public title, and nothing about a firm or a client', () => {
    const user = buildTranslationUserPrompt(TR);
    expect(user).toContain(TR.bodyTr);
    expect(user).not.toMatch(/@|müvekkil adı|büro adı/i);
  });
});

describe('the call', () => {
  const usage = { input_tokens: 10, output_tokens: 20, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
  const fake = (parsed: unknown, stop = 'end_turn') => ({
    messages: {
      parse: async () => ({ parsed_output: parsed, stop_reason: stop, usage }),
    },
  }) as never;

  it('returns a faithful translation', async () => {
    const result = await translateSummary(fake({ subject: 'Liveness verification now mandatory', body: 'Mandatory from 1 January 2027, fines up to TRY 256,357.' }), 'claude-opus-5', TR);
    expect(result.ok).toBe(true);
  });

  it('refuses one that moved a date, and says which', async () => {
    const result = await translateSummary(fake({ subject: 'Liveness verification now mandatory', body: 'Mandatory from 1 February 2027.' }), 'claude-opus-5', TR);
    expect(result).toMatchObject({ ok: false, reason: 'drift', detail: expect.stringContaining('2027-02-01') });
  });

  it('checks a German answer by German rules', async () => {
    const faithful = await translateSummary(
      fake({ subject: 'Lebenderkennung jetzt verpflichtend', body: 'Verpflichtend ab 1. Januar 2027, Bußgeld bis zu 256.357 TRY.' }),
      'claude-opus-5',
      TR,
      'de',
    );
    expect(faithful.ok).toBe(true);
    const moved = await translateSummary(
      fake({ subject: 'Lebenderkennung jetzt verpflichtend', body: 'Verpflichtend ab 1. März 2027.' }),
      'claude-opus-5',
      TR,
      'de',
    );
    expect(moved).toMatchObject({ ok: false, reason: 'drift', detail: expect.stringContaining('2027-03-01') });
  });

  it('reports a refusal as a refusal', async () => {
    const result = await translateSummary(fake(null, 'refusal'), 'claude-opus-5', TR);
    expect(result).toMatchObject({ ok: false, reason: 'refused' });
  });
});
