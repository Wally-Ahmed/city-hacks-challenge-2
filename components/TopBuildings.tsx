// Bonus: the five buildings carrying the most open work right now, as a ranked
// bar chart. Clicking a building filters the table to it (via the search box),
// turning the "where's the pain?" signal straight into a focused list.

import type { BuildingRollup } from "@/lib/derive";

export function TopBuildings({
  buildings,
  activeName,
  onPick,
}: {
  buildings: BuildingRollup[];
  activeName: string | null;
  onPick: (name: string) => void;
}) {
  const max = Math.max(1, ...buildings.map((b) => b.openCount));

  return (
    <section className="rounded-[var(--radius-card)] border border-border bg-surface p-4">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-sm font-semibold text-fg">Top buildings by open work</h2>
        <span className="text-[11px] uppercase tracking-wide text-subtle">
          Hotspots
        </span>
      </div>

      {buildings.length === 0 ? (
        <p className="py-6 text-center text-xs text-subtle">No open work orders.</p>
      ) : (
        <ol className="flex flex-col gap-2.5">
          {buildings.map((b, i) => {
            const pct = Math.round((b.openCount / max) * 100);
            const active = b.locationName === activeName;
            return (
              <li key={b.locationId}>
                <button
                  type="button"
                  onClick={() => onPick(b.locationName)}
                  className={`group block w-full rounded-lg border px-3 py-2 text-left transition-colors ${
                    active
                      ? "border-brand/40 bg-brand/10"
                      : "border-transparent hover:border-border hover:bg-surface-2"
                  }`}
                >
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <span className="flex min-w-0 items-center gap-2">
                      <span className="font-mono text-xs text-subtle">{i + 1}</span>
                      <span className="truncate text-sm text-fg">{b.locationName}</span>
                    </span>
                    <span className="shrink-0 font-mono text-sm font-semibold tabular-nums text-brand">
                      {b.openCount}
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-2">
                    <div
                      className="h-full rounded-full bg-energy transition-[width] duration-500"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </button>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
