// Pure, dependency-free helpers for turning raw work orders into the numbers
// and groupings the dashboard renders. Safe to import from both the server
// route and client components (no secrets, no I/O).

import type {
  PriorityBucket,
  StatusBucket,
  WorkOrder,
} from "@/lib/types";

/** Map any raw status string into one of our stable buckets. */
export function normalizeStatus(raw: string | null | undefined): StatusBucket {
  const s = (raw ?? "").toLowerCase().replace(/[\s-]+/g, "_");
  if (!s) return "unknown";
  if (s.includes("progress") || s === "active" || s === "started")
    return "in_progress";
  if (
    s.includes("complete") ||
    s.includes("done") ||
    s.includes("closed") ||
    s.includes("resolved")
  )
    return "completed";
  if (s.includes("hold") || s.includes("pending") || s.includes("blocked"))
    return "on_hold";
  if (s.includes("cancel") || s.includes("void")) return "cancelled";
  if (
    s.includes("open") ||
    s.includes("new") ||
    s.includes("scheduled") ||
    s.includes("to_do") ||
    s === "todo" ||
    s.includes("backlog") ||
    s.includes("not_started")
  )
    return "open";
  return "unknown";
}

/** Map any raw priority string into one of our stable buckets. */
export function normalizePriority(
  raw: string | null | undefined,
): PriorityBucket {
  const s = (raw ?? "").toLowerCase().trim();
  if (!s) return "unknown";
  if (s.includes("critical") || s.includes("urgent") || s === "p1" || s === "1")
    return "critical";
  if (s.includes("high") || s === "p2" || s === "2") return "high";
  if (
    s.includes("medium") ||
    s.includes("moderate") ||
    s.includes("normal") ||
    s === "p3" ||
    s === "3"
  )
    return "medium";
  if (s.includes("low") || s.includes("minor") || s === "p4" || s === "4")
    return "low";
  return "unknown";
}

const TERMINAL: ReadonlySet<StatusBucket> = new Set(["completed", "cancelled"]);

/** A work order is overdue when it has a past due date and isn't finished. */
export function isOverdue(wo: WorkOrder, now: Date = new Date()): boolean {
  if (!wo.dueDate) return false;
  if (TERMINAL.has(normalizeStatus(wo.status))) return false;
  const due = new Date(wo.dueDate);
  if (Number.isNaN(due.getTime())) return false;
  return due.getTime() < now.getTime();
}

export interface Counters {
  open: number;
  inProgress: number;
  overdue: number;
  completed: number;
  total: number;
}

/** The counter row. `overdue` deliberately cross-cuts open + in-progress. */
export function computeCounters(
  workOrders: WorkOrder[],
  now: Date = new Date(),
): Counters {
  const c: Counters = {
    open: 0,
    inProgress: 0,
    overdue: 0,
    completed: 0,
    total: workOrders.length,
  };
  for (const wo of workOrders) {
    const bucket = normalizeStatus(wo.status);
    if (bucket === "open") c.open += 1;
    else if (bucket === "in_progress") c.inProgress += 1;
    else if (bucket === "completed") c.completed += 1;
    if (isOverdue(wo, now)) c.overdue += 1;
  }
  return c;
}

export interface BuildingRollup {
  locationId: string;
  locationName: string;
  address: string | null;
  openCount: number;
  totalCount: number;
}

/**
 * Bonus: top buildings by *open* (incl. in-progress, not yet finished) work
 * orders. Returns up to `limit` buildings sorted by open count desc.
 */
export function topBuildingsByOpen(
  workOrders: WorkOrder[],
  limit = 5,
): BuildingRollup[] {
  const byId = new Map<string, BuildingRollup>();
  for (const wo of workOrders) {
    const loc = wo.location;
    if (!loc) continue;
    const entry =
      byId.get(loc.id) ??
      ({
        locationId: loc.id,
        locationName: loc.locationName,
        address: loc.address ?? null,
        openCount: 0,
        totalCount: 0,
      } satisfies BuildingRollup);
    entry.totalCount += 1;
    if (!TERMINAL.has(normalizeStatus(wo.status))) entry.openCount += 1;
    byId.set(loc.id, entry);
  }
  return [...byId.values()]
    .sort((a, b) => b.openCount - a.openCount || b.totalCount - a.totalCount)
    .slice(0, limit);
}

/** Format an ISO date as a short, human due-date label. */
export function formatDate(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

/** Relative "due in 3 days" / "2 days overdue" label. */
export function dueRelative(iso: string | null, now: Date = new Date()): string {
  if (!iso) return "No due date";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const ms = d.getTime() - now.getTime();
  const days = Math.round(ms / 86_400_000);
  if (days === 0) return "Due today";
  if (days > 0) return `Due in ${days} day${days === 1 ? "" : "s"}`;
  const overdue = Math.abs(days);
  return `${overdue} day${overdue === 1 ? "" : "s"} overdue`;
}
