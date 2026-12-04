/**
 * What a panel screen shows while its data is on the way.
 *
 * Shaped like the screen it stands in for - a dark rail, a paper work area, a
 * few ruled lines - so the switch to the real content is a fill rather than a
 * jump. Most screens render instantly today; this matters once they fetch.
 */
export default function PanelLoading() {
  return (
    <div className="min-h-screen bg-paper-100 lg:grid lg:grid-cols-[264px_minmax(0,1fr)]" aria-busy="true">
      <div className="hidden bg-ink-900 lg:block" />
      <div className="px-5 py-7 sm:px-8 sm:py-9">
        <p className="sr-only" role="status">
          Yükleniyor…
        </p>
        <div className="h-7 w-56 animate-pulse rounded-lg bg-black/[0.07]" />
        <div className="mt-3 h-4 w-80 max-w-full animate-pulse rounded bg-black/[0.05]" />
        <div className="mt-9 space-y-3">
          {[0, 1, 2, 3].map((row) => (
            <div key={row} className="h-[88px] animate-pulse rounded-card border border-black/6 bg-paper-50" />
          ))}
        </div>
      </div>
    </div>
  );
}
