import { Shell } from '@/components/panel/Shell';
import { CustomSourceCard } from '@/components/panel/CustomSourceCard';
import { SOURCES, SOURCES_UPDATED_AT, offWindowTr, scheduleTr } from '@/lib/product';

export const metadata = { title: 'Kaynaklar' };

/**
 * Which institutions this firm follows, and when each is read.
 *
 * Read from the running catalogue, so the window a lawyer sees here is the
 * window the scheduler opens. The ones we do not read directly are listed with
 * the reason in place, because a list that hides them invites the question
 * "where is KAP?" every week; saying why once answers it.
 */
export default function SourcesPage() {
  const live = SOURCES.filter((source) => source.state === 'live');
  const viaGazette = SOURCES.filter((source) => source.state === 'via_gazette');
  const pending = SOURCES.filter((source) => source.state === 'pending');

  return (
    <Shell
      title="Kaynaklar"
      lede={`${live.length} kurum doğrudan okunuyor · ${viaGazette.length} kurum Resmî Gazete üzerinden · ${pending.length} kurum henüz yok`}
    >
      <div className="mx-auto max-w-[1080px] space-y-8">
        <section>
          <div className="mb-3 flex items-baseline justify-between gap-3">
            <h2 className="eyebrow text-text-on-paper-muted">Doğrudan okunuyor</h2>
            <p className="cite text-text-on-paper-muted">katalog {SOURCES_UPDATED_AT}</p>
          </div>
          <div className="overflow-hidden rounded-card border border-black/8 bg-paper-50">
            <ul className="divide-y divide-black/6">
              {live.map((source) => (
                <li key={source.key} className="flex flex-wrap items-start gap-x-4 gap-y-2 px-5 py-4">
                  <span className="relative mt-1.5 flex h-2 w-2 shrink-0">
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-seal-400 opacity-60" />
                    <span className="relative inline-flex h-2 w-2 rounded-full bg-seal-500" />
                  </span>

                  <div className="min-w-0 flex-1 basis-[260px]">
                    <p className="text-[14.5px] text-text-on-paper">{source.nameTr}</p>
                    <p className="mt-0.5 text-[12.5px] leading-[1.55] text-text-on-paper-muted">
                      {source.coverageTr}
                    </p>
                  </div>

                  <div className="min-w-0 basis-[300px] text-left sm:text-right">
                    <p className="cite text-[12px] text-text-on-paper">{scheduleTr(source)}</p>
                    <p className="cite mt-0.5 text-[11.5px] text-text-on-paper-muted">{offWindowTr(source)}</p>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section>
          <h2 className="eyebrow mb-3 text-text-on-paper-muted">Resmî Gazete üzerinden izleniyor</h2>
          <div className="overflow-hidden rounded-card border border-black/8 bg-paper-50">
            <ul className="divide-y divide-black/6">
              {viaGazette.map((source) => (
                <li key={source.key} className="px-5 py-4">
                  <p className="text-[14px] text-text-on-paper">{source.nameTr}</p>
                  <p className="mt-0.5 text-[12.5px] leading-[1.6] text-text-on-paper-muted">
                    {source.coverageTr} izleniyor. {source.noteTr}
                  </p>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section>
          <h2 className="eyebrow mb-3 text-text-on-paper-muted">Henüz okunmuyor</h2>
          <div className="overflow-hidden rounded-card border border-dashed border-black/12 bg-paper-50/60">
            <ul className="divide-y divide-black/6">
              {pending.map((source) => (
                <li key={source.key} className="px-5 py-3.5">
                  <p className="text-[14px] text-text-on-paper">{source.nameTr}</p>
                  <p className="mt-0.5 text-[12.5px] leading-[1.6] text-text-on-paper-muted">{source.noteTr}</p>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <CustomSourceCard />

        <p className="text-[12.5px] leading-[1.7] text-text-on-paper-muted">
          Kaynakları nazikçe okuyoruz: alan adı başına tek istek, aralarda en az beş saniye, gece
          00:00–06:00 arası hiç istek yok ve <span className="cite">robots.txt</span>’ye uyarak. Her
          istek kayda geçer. Saatler İstanbul saatidir.
        </p>
      </div>
    </Shell>
  );
}
