// Small presentational badges. Color comes from the normalized bucket; the
// label shows the raw API value so operators see exactly what the system says.

import { normalizePriority, normalizeStatus } from "@/lib/derive";

export function StatusBadge({ status }: { status: string }) {
  const bucket = normalizeStatus(status);
  const styles: Record<string, string> = {
    open: "bg-open/15 text-open ring-open/30",
    in_progress: "bg-progress/15 text-progress ring-progress/30",
    completed: "bg-completed/15 text-completed ring-completed/30",
    on_hold: "bg-hold/15 text-hold ring-hold/30",
    cancelled: "bg-subtle/15 text-subtle ring-subtle/30",
    unknown: "bg-subtle/15 text-muted ring-subtle/30",
  };
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset whitespace-nowrap ${styles[bucket]}`}
    >
      <span className="size-1.5 rounded-full bg-current" />
      {status || "Unknown"}
    </span>
  );
}

export function PriorityBadge({ priority }: { priority: string }) {
  const bucket = normalizePriority(priority);
  const styles: Record<string, string> = {
    critical: "bg-crit/15 text-crit ring-crit/30",
    high: "bg-high/15 text-high ring-high/30",
    medium: "bg-med/15 text-med ring-med/30",
    low: "bg-low/20 text-muted ring-low/40",
    unknown: "bg-subtle/15 text-muted ring-subtle/30",
  };
  return (
    <span
      className={`inline-flex items-center rounded-md px-2 py-0.5 text-xs font-semibold ring-1 ring-inset whitespace-nowrap ${styles[bucket]}`}
    >
      {priority || "—"}
    </span>
  );
}

/** Red "overdue" pill, shown next to due dates in the past. */
export function OverdueTag() {
  return (
    <span className="inline-flex items-center rounded-md bg-overdue/15 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-overdue ring-1 ring-inset ring-overdue/30">
      Overdue
    </span>
  );
}
