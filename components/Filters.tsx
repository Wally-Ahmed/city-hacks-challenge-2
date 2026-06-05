// Filter controls for the work-order table: free-text search + status and
// priority dropdowns. Kept controlled so the counter cards and these stay in
// sync (clicking a counter updates the status dropdown and vice-versa).

import type { PriorityBucket } from "@/lib/types";

export type StatusFilter =
  | "all"
  | "open"
  | "in_progress"
  | "on_hold"
  | "completed"
  | "overdue";

export const STATUS_OPTIONS: { value: StatusFilter; label: string }[] = [
  { value: "all", label: "All statuses" },
  { value: "open", label: "Open" },
  { value: "in_progress", label: "In Progress" },
  { value: "on_hold", label: "On Hold" },
  { value: "completed", label: "Completed" },
  { value: "overdue", label: "Overdue" },
];

export const PRIORITY_OPTIONS: { value: PriorityBucket | "all"; label: string }[] = [
  { value: "all", label: "All priorities" },
  { value: "critical", label: "Critical" },
  { value: "high", label: "High" },
  { value: "medium", label: "Medium" },
  { value: "low", label: "Low" },
];

export function Filters({
  search,
  onSearch,
  status,
  onStatus,
  priority,
  onPriority,
  resultCount,
  totalCount,
}: {
  search: string;
  onSearch: (v: string) => void;
  status: StatusFilter;
  onStatus: (v: StatusFilter) => void;
  priority: PriorityBucket | "all";
  onPriority: (v: PriorityBucket | "all") => void;
  resultCount: number;
  totalCount: number;
}) {
  const selectClass =
    "rounded-lg border border-border bg-surface-2 px-3 py-2 text-sm text-fg outline-none transition-colors hover:border-border-strong focus:border-brand focus:ring-1 focus:ring-brand/40";

  return (
    <div className="flex flex-col gap-3 border-b border-border px-4 py-3 sm:flex-row sm:items-center">
      {/* Search */}
      <div className="relative flex-1">
        <svg
          className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-subtle"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
        >
          <circle cx="11" cy="11" r="7" />
          <path d="m21 21-4.3-4.3" strokeLinecap="round" />
        </svg>
        <input
          type="search"
          value={search}
          onChange={(e) => onSearch(e.target.value)}
          placeholder="Search title, asset, building, assignee…"
          className="w-full rounded-lg border border-border bg-surface-2 py-2 pl-9 pr-3 text-sm text-fg placeholder:text-subtle outline-none transition-colors hover:border-border-strong focus:border-brand focus:ring-1 focus:ring-brand/40"
        />
      </div>

      <select
        value={status}
        onChange={(e) => onStatus(e.target.value as StatusFilter)}
        className={selectClass}
        aria-label="Filter by status"
      >
        {STATUS_OPTIONS.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>

      <select
        value={priority}
        onChange={(e) => onPriority(e.target.value as PriorityBucket | "all")}
        className={selectClass}
        aria-label="Filter by priority"
      >
        {PRIORITY_OPTIONS.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>

      <div className="flex items-center gap-3 text-xs text-muted">
        <span className="tabular-nums whitespace-nowrap">
          <span className="font-semibold text-fg">{resultCount}</span> / {totalCount}
        </span>
      </div>
    </div>
  );
}
