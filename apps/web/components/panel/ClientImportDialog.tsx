'use client';

import Link from 'next/link';
import { useMemo, useRef, useState } from 'react';
import { Dialog, DialogButton } from '@/components/ui/Dialog';
import {
  ImportError,
  previewImport,
  readClientFile,
  templateCsv,
  withSegments,
  type ParsedFile,
  type RowVerdict,
} from '@/lib/client-import';
import { AUDIENCE_LABEL, CONSENT_SOURCES, type ConsentSourceKey } from '@/lib/panel-data';
import { ProfileChips } from './ProfileFields';

/**
 * A client list from a spreadsheet, in three steps a lawyer can follow.
 *
 * 1. The file - read here, in the browser, and never uploaded. The screen says
 *    so before the file is picked, and after it is read it names the columns it
 *    ignored: a firm's spreadsheet usually has names and phone numbers in it,
 *    and the lawyer should see that those stayed behind.
 * 2. What would happen, row by row - added, already on the list, or not
 *    importable and why - and whether the whole file fits the package.
 * 3. The consent, once for the batch, with the same declaration the one-by-one
 *    form asks for. ETK puts the burden of proof on the firm; each client is
 *    recorded with the source chosen here.
 */

type Step = 'file' | 'preview' | 'consent';

/** What the firm may declare a whole file to be, when its rows say nothing. */
type FillSegment = 'investor' | 'entrepreneur' | 'both' | null;

const FILL_SEGMENTS: Record<'none' | 'investor' | 'entrepreneur' | 'both', ('entrepreneur' | 'investor')[]> = {
  none: [],
  investor: ['investor'],
  entrepreneur: ['entrepreneur'],
  both: ['investor', 'entrepreneur'],
};

export interface ImportedClient {
  email: string;
  segmentler: ('entrepreneur' | 'investor')[];
  sektorler: RowVerdict['row']['sectors'];
  lisanslar: RowVerdict['row']['licenses'];
  konular: RowVerdict['row']['topics'];
  dil: RowVerdict['row']['language'];
}

export function ClientImportDialog({
  existing,
  limit,
  inUse,
  onClose,
  onImport,
  onUpgrade,
}: {
  /** The firm's clients by address, to tell new rows from ones already listed. */
  existing: ReadonlyMap<string, { optedOut: boolean }>;
  limit: number | null;
  inUse: number;
  onClose: () => void;
  onImport: (clients: { add: ImportedClient[]; update: ImportedClient[] }, consentTr: string) => void;
  onUpgrade: () => void;
}) {
  const [step, setStep] = useState<Step>('file');
  const [parsed, setParsed] = useState<ParsedFile | null>(null);
  const [fileName, setFileName] = useState('');
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [updateExisting, setUpdateExisting] = useState(false);
  const [consentSource, setConsentSource] = useState<ConsentSourceKey | null>(null);
  const [consentNote, setConsentNote] = useState('');
  const [attested, setAttested] = useState(false);
  // What the firm says the rows without a segment are. Null until they say:
  // who a client is decides what they are sent, and that is not ours to guess.
  const [fillSegment, setFillSegment] = useState<FillSegment>(null);
  const input = useRef<HTMLInputElement>(null);

  const rows = useMemo(
    () => (parsed ? withSegments(parsed.rows, FILL_SEGMENTS[fillSegment ?? 'none']) : []),
    [parsed, fillSegment],
  );
  const missingSegment = parsed ? parsed.rows.filter((r) => r.segments.length === 0).length : 0;
  const verdicts = useMemo(
    () => previewImport(rows, existing, updateExisting),
    [rows, existing, updateExisting],
  );
  const adds = verdicts.filter((v) => v.outcome === 'add');
  const updates = verdicts.filter((v) => v.outcome === 'update');
  const skips = verdicts.filter((v) => v.outcome === 'skip');
  const overBy = limit === null ? 0 : Math.max(0, inUse + adds.length - limit);
  const withUnknown = verdicts.filter((v) => v.outcome !== 'skip' && v.row.unknown.length > 0).length;

  async function read(file: File) {
    setError(null);
    setReading(true);
    try {
      const result = await readClientFile(file);
      if (result.rows.length === 0) throw new ImportError('Dosyada müvekkil satırı bulunamadı.');
      setParsed(result);
      setFileName(file.name);
      setStep('preview');
    } catch (err) {
      setError(err instanceof ImportError ? err.message : 'Dosya okunamadı. CSV ya da .xlsx olduğundan emin olun.');
    } finally {
      setReading(false);
    }
  }

  function downloadTemplate() {
    const url = URL.createObjectURL(new Blob([templateCsv()], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'mevzudar-muvekkil-sablonu.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1_000);
  }

  function finish() {
    if (!consentSource) {
      setError('Onayın kaynağını seçin — ETK’da ispat yükü gönderen büroya aittir.');
      return;
    }
    if (!attested) {
      setError('Listedeki herkese bilgilendirme göndermeye dayanağınız olduğunu beyan edin.');
      return;
    }
    const toClient = (v: RowVerdict): ImportedClient => ({
      email: v.row.email,
      segmentler: v.row.segments,
      sektorler: v.row.sectors,
      lisanslar: v.row.licenses,
      konular: v.row.topics,
      dil: v.row.language,
    });
    const label = CONSENT_SOURCES.find((c) => c.key === consentSource)?.labelTr ?? 'Mevcut müvekkil';
    onImport({ add: adds.map(toClient), update: updates.map(toClient) }, label);
  }

  const title =
    step === 'file' ? 'Müvekkil listesini yükleyin' : step === 'preview' ? 'Ne olacağına bakın' : 'Onayın dayanağı';

  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      eyebrow={`Toplu ekleme · ${step === 'file' ? '1' : step === 'preview' ? '2' : '3'} / 3`}
      title={title}
      description={
        step === 'file' ? (
          <>
            Excel (.xlsx) ya da CSV. Dosya <span className="text-text-on-paper">bilgisayarınızda, tarayıcıda okunur</span>;
            sunucumuza yüklenmez. Yalnızca e-posta ve segment, lisans, sektör, konu, dil etiketleri gönderilir — ad,
            telefon gibi diğer sütunlar okunmaz.
          </>
        ) : step === 'preview' ? (
          <>
            <span className="text-text-on-paper">{fileName}</span> okundu. Aşağıda her satırın ne olacağı yazıyor; henüz
            hiçbir şey kaydedilmedi.
          </>
        ) : (
          'Listedeki her müvekkil, burada seçtiğiniz dayanakla kaydedilir. Tek tek eklerken sorulan beyanın aynısıdır.'
        )
      }
      footer={
        step === 'file' ? (
          <DialogButton variant="quiet" onClick={onClose}>
            Vazgeç
          </DialogButton>
        ) : step === 'preview' ? (
          <>
            <DialogButton variant="quiet" onClick={() => { setParsed(null); setStep('file'); }}>
              Başka dosya
            </DialogButton>
            {overBy > 0 ? (
              <DialogButton variant="primary" onClick={onUpgrade}>
                Paketi incele
              </DialogButton>
            ) : (
              <DialogButton
                variant="primary"
                disabled={adds.length + updates.length === 0}
                onClick={() => { setError(null); setStep('consent'); }}
              >
                Devam · {adds.length + updates.length} müvekkil
              </DialogButton>
            )}
          </>
        ) : (
          <>
            <DialogButton variant="quiet" onClick={() => setStep('preview')}>
              Geri
            </DialogButton>
            <DialogButton variant="primary" onClick={finish}>
              {adds.length > 0 ? `${adds.length} müvekkili ekle` : `${updates.length} müvekkili güncelle`}
              {adds.length > 0 && updates.length > 0 ? ` · ${updates.length} güncelle` : ''}
            </DialogButton>
          </>
        )
      }
    >
      {step === 'file' && (
        <div>
          <button
            type="button"
            onClick={() => input.current?.click()}
            onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              const file = e.dataTransfer.files[0];
              if (file) void read(file);
            }}
            className={`flex w-full flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed px-6 py-12 text-center transition-colors duration-200 ${
              dragging ? 'border-seal-500 bg-seal-500/[0.05]' : 'border-black/15 bg-white hover:border-black/30'
            }`}
          >
            <svg width="30" height="30" viewBox="0 0 30 30" fill="none" aria-hidden className="text-text-on-paper-muted">
              <path d="M9 5h8l6 6v14H9z" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
              <path d="M16.5 5.2V11H23M12.5 16h7M12.5 20h5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
            </svg>
            <span className="text-[14.5px] font-semibold text-text-on-paper">
              {reading ? 'Okunuyor…' : 'Dosyayı buraya bırakın ya da seçin'}
            </span>
            <span className="cite text-text-on-paper-muted">.xlsx · .csv — en fazla 2.000 satır</span>
          </button>
          <input
            ref={input}
            type="file"
            accept=".xlsx,.csv,.txt,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            className="sr-only"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void read(file);
              e.target.value = '';
            }}
          />

          {error && (
            <p className="mt-3 text-[13px] text-seal-600" role="alert">
              {error}
            </p>
          )}

          <div className="mt-5 grid gap-3 sm:grid-cols-[1fr_auto] sm:items-center">
            <p className="text-[12.5px] leading-[1.65] text-text-on-paper-muted">
              Başlık satırında <span className="text-text-on-paper">E-posta</span> ve{' '}
              <span className="text-text-on-paper">Segment</span> sütunları yeterli. Lisans, Sektör, Konular ve Dil
              isteğe bağlı; birden fazla değer virgülle ayrılabilir. Etiketler panelde gördüğünüz adlarla ya da
              kısaltmalarıyla yazılabilir.
            </p>
            <button
              type="button"
              onClick={downloadTemplate}
              className="rounded-full border border-black/15 px-4 py-2.5 text-[13px] font-semibold text-text-on-paper transition-colors hover:border-black/30 hover:bg-black/[0.03]"
            >
              Şablonu indir
            </button>
          </div>
        </div>
      )}

      {step === 'preview' && parsed && (
        <div>
          <div className="grid grid-cols-3 gap-2">
            <Count label="Eklenecek" value={adds.length} tone="good" />
            <Count label={updateExisting ? 'Güncellenecek' : 'Zaten listede'} value={updateExisting ? updates.length : skips.filter((s) => s.reasonTr === 'Zaten listede.').length} tone="neutral" />
            <Count label="Eklenemeyen" value={skips.filter((s) => s.reasonTr !== 'Zaten listede.').length} tone={skips.length > 0 ? 'warn' : 'neutral'} />
          </div>

          {overBy > 0 && (
            <div className="mt-3 rounded-xl border border-seal-500/30 bg-seal-500/[0.05] px-4 py-3 text-[13px] leading-[1.6] text-text-on-paper" role="alert">
              Bu dosya paket sınırınızı <span className="font-semibold">{overBy} müvekkil</span> aşıyor (sınır {limit},
              listede {inUse}). Hiçbir satır eklenmez; dosyayı bölün ya da paketi yükseltin.
            </div>
          )}

          <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 rounded-xl bg-paper-100 px-4 py-3 text-[12.5px] text-text-on-paper-muted">
            <span>
              Okunan sütunlar:{' '}
              <span className="text-text-on-paper">{Object.values(parsed.columns).join(', ')}</span>
            </span>
            {parsed.ignored.length > 0 && (
              <span>
                Okunmayan, gönderilmeyen: <span className="text-text-on-paper">{parsed.ignored.join(', ')}</span>
              </span>
            )}
            {parsed.truncated && <span className="text-seal-600">İlk 2.000 satır okundu; gerisi için ikinci bir dosya yükleyin.</span>}
          </div>

          {missingSegment > 0 && (
            <div className="mt-3 rounded-xl border border-black/8 bg-paper-100 px-4 py-3">
              <p className="text-[13px] leading-[1.6] text-text-on-paper">
                <span className="font-semibold">{missingSegment} satırda segment yok.</span> Segment, hangi
                düzenlemenin kime gideceğini belirler; dosyada yoksa siz söyleyin.
              </p>
              <div role="radiogroup" aria-label="Segmenti olmayan satırlar" className="mt-2.5 flex flex-wrap gap-1.5">
                {([
                  ['investor', 'Hepsi yatırımcı'],
                  ['entrepreneur', 'Hepsi girişimci'],
                  ['both', 'Hepsi ikisi de'],
                  [null, 'Boş kalsın'],
                ] as const).map(([value, label]) => (
                  <button
                    key={label}
                    type="button"
                    role="radio"
                    aria-checked={fillSegment === value}
                    onClick={() => setFillSegment(value)}
                    className={`rounded-lg px-3 py-1.5 text-[12.5px] ${
                      fillSegment === value ? 'bg-ink-900 text-text-on-ink' : 'bg-white text-text-on-paper-muted hover:text-text-on-paper'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {existing.size > 0 && verdicts.some((v) => existing.has(v.row.email)) && (
            <label className="mt-3 flex cursor-pointer items-center gap-2.5 text-[13px] text-text-on-paper">
              <input
                type="checkbox"
                checked={updateExisting}
                onChange={(e) => setUpdateExisting(e.target.checked)}
                className="h-4 w-4 accent-[#d51b2f]"
              />
              Zaten listede olanların segment ve profilini bu dosyadakiyle güncelle
            </label>
          )}

          <div className="mt-3 max-h-[340px] overflow-auto rounded-xl border border-black/8 bg-white">
            <table className="w-full min-w-[620px] text-left text-[12.5px]">
              <thead className="sticky top-0 bg-paper-50 text-text-on-paper-muted">
                <tr>
                  <th className="cite px-3 py-2 font-normal">Satır</th>
                  <th className="px-3 py-2 font-normal">E-posta</th>
                  <th className="px-3 py-2 font-normal">Segment</th>
                  <th className="px-3 py-2 font-normal">Profil</th>
                  <th className="px-3 py-2 font-normal">Sonuç</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/6">
                {verdicts.map((v) => (
                  <tr key={v.row.line} className={v.outcome === 'skip' ? 'bg-black/[0.015]' : ''}>
                    <td className="cite px-3 py-2 text-text-on-paper-muted">{v.row.line}</td>
                    <td className={`max-w-[220px] truncate px-3 py-2 ${v.outcome === 'skip' ? 'text-text-on-paper-muted' : 'text-text-on-paper'}`}>
                      {v.row.email || '—'}
                    </td>
                    <td className="px-3 py-2 text-text-on-paper">
                      {v.row.segments.map((s) => AUDIENCE_LABEL[s]).join(' · ') || '—'}
                    </td>
                    <td className="px-3 py-2">
                      <ProfileChips sektorler={v.row.sectors} lisanslar={v.row.licenses} dil={v.row.language} max={2} />
                      {v.row.unknown.length > 0 && (
                        <span className="mt-1 block text-[11.5px] text-brass-500" title="Bu değerler listedeki hiçbir etiketle eşleşmedi ve alınmadı">
                          tanınmadı: {v.row.unknown.join(', ')}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2">
                      {v.outcome === 'add' ? (
                        <span className="cite rounded-full bg-verdict-500/10 px-2 py-0.5 text-verdict-600">eklenecek</span>
                      ) : v.outcome === 'update' ? (
                        <span className="cite rounded-full bg-brass-400/15 px-2 py-0.5 text-brass-500">güncellenecek</span>
                      ) : (
                        <span className="text-[12px] text-text-on-paper-muted">{v.reasonTr}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {withUnknown > 0 && (
            <p className="mt-2 text-[12px] leading-[1.6] text-text-on-paper-muted">
              {withUnknown} satırda tanınmayan bir etiket var; o değerler alınmadan eklenir. Boş profil hiçbir yayını
              elemez, sonradan panelden tamamlayabilirsiniz.
            </p>
          )}
        </div>
      )}

      {step === 'consent' && (
        <div>
          <fieldset>
            <legend className="text-[13px] font-medium text-text-on-paper">Bu kişilere yazma izniniz nereden geliyor?</legend>
            <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
              {CONSENT_SOURCES.map((source) => {
                const on = consentSource === source.key;
                return (
                  <label
                    key={source.key}
                    className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition-colors duration-200 ${
                      on ? 'border-seal-500 bg-seal-500/[0.06]' : 'border-black/10 hover:border-black/25'
                    }`}
                  >
                    <input
                      type="radio"
                      name="toplu-onay-kaynagi"
                      checked={on}
                      onChange={() => { setConsentSource(source.key); setError(null); }}
                      className="mt-0.5 h-4 w-4 shrink-0 accent-[#d51b2f]"
                    />
                    <span>
                      <span className="block text-[13px] font-medium text-text-on-paper">{source.labelTr}</span>
                      <span className="mt-0.5 block text-[12px] leading-[1.5] text-text-on-paper-muted">{source.hintTr}</span>
                    </span>
                  </label>
                );
              })}
            </div>
          </fieldset>

          <label className="mt-4 block">
            <span className="block text-[13px] font-medium text-text-on-paper">
              Kanıt notu <span className="font-normal text-text-on-paper-muted">(isteğe bağlı, hepsi için)</span>
            </span>
            <input
              value={consentNote}
              onChange={(e) => setConsentNote(e.target.value.slice(0, 2000))}
              placeholder="ör. Müvekkil sözleşmeleri, Ek-3 bilgilendirme onayı — büro arşivi"
              className="mt-1.5 w-full rounded-xl border border-black/10 bg-white px-3.5 py-2.5 text-[13.5px] text-text-on-paper placeholder:text-text-on-paper-muted/60 focus:border-seal-500/50 focus:outline-none"
            />
          </label>

          <label className="mt-4 flex cursor-pointer items-start gap-3 rounded-xl bg-paper-100 p-3.5">
            <input
              type="checkbox"
              checked={attested}
              onChange={(e) => { setAttested(e.target.checked); setError(null); }}
              className="mt-0.5 h-4 w-4 shrink-0 accent-[#d51b2f]"
            />
            <span className="text-[12.5px] leading-[1.6] text-text-on-paper">
              Listedeki {adds.length + updates.length} kişinin her birine mevzuat bilgilendirmesi göndermek için yukarıda
              seçtiğim dayanağa sahip olduğumu ve kişilerin{' '}
              <Link href="/yasal/muvekkil-aydinlatma-sablonu" target="_blank" className="underline underline-offset-4">
                aydınlatıldığını
              </Link>{' '}
              beyan ederim. Beyan, kaynak ve tarih her müvekkil için ayrı kayda geçer.
            </span>
          </label>

          {error && (
            <p className="mt-3 text-[12.5px] text-seal-600" role="alert">
              {error}
            </p>
          )}
        </div>
      )}
    </Dialog>
  );
}

function Count({ label, value, tone }: { label: string; value: number; tone: 'good' | 'neutral' | 'warn' }) {
  const color = tone === 'good' ? 'text-verdict-600' : tone === 'warn' ? 'text-brass-500' : 'text-text-on-paper';
  return (
    <div className="rounded-xl border border-black/8 bg-white px-3.5 py-3">
      <p className="eyebrow text-text-on-paper-muted">{label}</p>
      <p className={`display mt-1 text-[24px] leading-none ${color}`}>{value}</p>
    </div>
  );
}
