/**
 * Shown at once while a screen that waits for Priority is being prepared. Without it a click seems
 * to do nothing, and people click again. The bar at the top and the grey blocks tell them the click
 * worked. The screens put it in a Suspense AFTER checking the permission, so a person who may not
 * open a screen still gets "not found" straight away.
 */
export function LoadingScreen() {
  return (
    <div data-loading aria-busy="true" role="status" className="space-y-6">
      <div className="fixed start-0 end-0 top-0 z-50 h-1 overflow-hidden bg-gold-soft">
        <div className="loading-bar h-full w-1/3 bg-gold" />
      </div>
      <div className="flex items-center gap-4">
        <div className="size-14 shrink-0 animate-pulse rounded-full bg-muted" />
        <div className="space-y-2">
          <div className="h-3 w-24 animate-pulse rounded bg-muted" />
          <div className="h-8 w-64 max-w-[60vw] animate-pulse rounded bg-muted" />
        </div>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {[0, 1, 2, 3].map((n) => (
          <div key={n} className="h-28 animate-pulse rounded-2xl border border-border bg-card" />
        ))}
      </div>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {[0, 1, 2].map((n) => (
          <div key={n} className="h-56 animate-pulse rounded-2xl border border-border bg-card" />
        ))}
      </div>
    </div>
  );
}
