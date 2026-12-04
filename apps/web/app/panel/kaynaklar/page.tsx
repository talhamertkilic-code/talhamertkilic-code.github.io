import { Shell } from '@/components/panel/Shell';
import { SOURCES } from '@/lib/product';

export const metadata = { title: 'Kaynaklar' };

/**
 * Which institutions this firm follows.
 *
 * Live sources get a switch; catalogued ones are shown greyed with the reason,
 * because a list that hides what is not ready invites the question "where is
 * KVKK?" every week. Saying "adaptör yazılıyor" once, in place, answers it.
 */
export default function SourcesPage() {
  const live = SOURCES.filter((source) => source.live);
  const planned = SOURCES.filter((source) => !source.live);

  return (
    <Shell title="Kaynaklar" lede={`${live.length} kaynak taranıyor · ${planned.length} kaynak katalogda`}>
      <div className="mx-auto max-w-[1080px] space-y-8">
        <section>
          <h2 className="eyebrow mb-3 text-text-on-paper-muted">Taranıyor</h2>
          <div className="overflow-hidden rounded-card border border-black/8 bg-paper-50">
            <ul className="divide-y divide-black/6">
              {live.map((source) => (
                <li key={source.domain} className="flex flex-wrap items-center gap-4 px-5 py-4">
                  <span className="relative flex h-2 w-2 shrink-0">
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-seal-400 opacity-60" />
                    <span className="relative inline-flex h-2 w-2 rounded-full bg-seal-500" />
                  </span>

                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[14.5px] text-text-on-paper">{source.nameTr}</p>
                    <p className="cite truncate text-text-on-paper-muted">{source.domain}</p>
                  </div>

                  <span className="cite shrink-0 rounded-full bg-verdict-500/10 px-2.5 py-1 text-verdict-600">
                    aktif
                  </span>

                  {/* A switch, on by default. Turning a source off is a firm-level
                      preference and does not stop us crawling it for everyone. */}
                  <span
                    aria-hidden
                    className="flex h-[22px] w-[38px] shrink-0 items-center rounded-full bg-seal-500 p-[3px]"
                  >
                    <span className="ml-auto h-4 w-4 rounded-full bg-white" />
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section>
          <h2 className="eyebrow mb-3 text-text-on-paper-muted">Katalogda, sırada</h2>
          <div className="overflow-hidden rounded-card border border-dashed border-black/12 bg-paper-50/60">
            <ul className="divide-y divide-black/6">
              {planned.map((source) => (
                <li key={source.domain} className="flex flex-wrap items-center gap-4 px-5 py-3.5 opacity-70">
                  <span aria-hidden className="h-2 w-2 shrink-0 rounded-full bg-black/15" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[14px] text-text-on-paper">{source.nameTr}</p>
                    <p className="cite truncate text-text-on-paper-muted">{source.domain}</p>
                  </div>
                  <span className="cite shrink-0 text-text-on-paper-muted">adaptör yazılıyor</span>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <p className="text-[12.5px] leading-[1.7] text-text-on-paper-muted">
          Kaynakları nazikçe okuyoruz: alan adı başına tek istek, aralarda en az beş saniye,
          yalnızca kurumun yayın saatlerinde ve <span className="cite">robots.txt</span>’ye uyarak.
          Her istek kayda geçer.
        </p>
      </div>
    </Shell>
  );
}
