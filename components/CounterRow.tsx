// The counter row. Each card is a one-click filter so a glance at the numbers
// turns directly into action ("12 overdue" -> click -> just the overdue list).

import type { Counters } from "@/lib/derive";

export type CounterKey = "total" | "open" | "in_progress" | "overdue";

const CARDS: {
  key: CounterKey;
  label: string;
  sub: string;
  accent: string; // text + ring color class stem
  glow: string;
}[] = [
  { key: "total", label: "All Work Orders", sub: "in this portfolio", accent: "text-fg", glow: "" },
  { key: "open", label: "Open", sub: "awaiting action", accent: "text-open", glow: "group-hover:shadow-[0_0_0_1px_var(--color-open)]" },
  { key: "in_progress", label: "In Progress", sub: "being worked", accent: "text-progress", glow: "group-hover:shadow-[0_0_0_1px_var(--color-progress)]" },
  { key: "overdue", label: "Overdue", sub: "past due date", accent: "text-overdue", glow: "group-hover:shadow-[0_0_0_1px_var(--color-overdue)]" },
];

export function CounterRow({
  counters,
  active,
  onSelect,
}: {
  counters: Counters;
  active: CounterKey | null;
  onSelect: (key: CounterKey) => void;
}) {
  const value: Record<CounterKey, number> = {
    total: counters.total,
    open: counters.open,
    in_progress: counters.inProgress,
    overdue: counters.overdue,
  };

  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {CARDS.map((c) => {
        const selected = active === c.key;
        return (
          <button
            key={c.key}
            type="button"
            onClick={() => onSelect(c.key)}
            aria-pressed={selected}
            className={`group relative overflow-hidden rounded-[var(--radius-card)] border bg-surface px-4 py-3.5 text-left transition-all ${
              selected
                ? "border-border-strong ring-1 ring-brand/40"
                : "border-border hover:border-border-strong"
            }`}
          >
            {/* accent rail */}
            <span
              className={`absolute inset-y-0 left-0 w-1 ${
                c.key === "overdue"
                  ? "bg-overdue"
                  : c.key === "open"
                    ? "bg-open"
                    : c.key === "in_progress"
                      ? "bg-progress"
                      : "bg-border-strong"
              } ${selected ? "opacity-100" : "opacity-50 group-hover:opacity-100"} transition-opacity`}
            />
            <div className="flex items-baseline justify-between">
              <span className={`font-mono text-3xl font-semibold tabular-nums ${c.accent}`}>
                {value[c.key]}
              </span>
              {c.key === "overdue" && counters.overdue > 0 && (
                <span className="size-2 rounded-full bg-overdue animate-pulse-dot" />
              )}
            </div>
            <div className="mt-1 text-sm font-medium text-fg">{c.label}</div>
            <div className="text-xs text-subtle">{c.sub}</div>
            {selected && (
              <div className="mt-1.5 text-[10px] font-semibold uppercase tracking-wide text-brand">
                Filtering
              </div>
            )}
          </button>
        );
      })}
    </div>
  );
}
