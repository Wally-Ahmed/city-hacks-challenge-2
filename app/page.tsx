"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type {
  PriorityBucket,
  WorkOrder,
  WorkOrdersResponse,
} from "@/lib/types";
import {
  computeCounters,
  isOverdue,
  normalizePriority,
  normalizeStatus,
  topBuildingsByOpen,
} from "@/lib/derive";
import { CounterRow, type CounterKey } from "@/components/CounterRow";
import { Filters, type StatusFilter } from "@/components/Filters";
import { WorkOrderTable } from "@/components/WorkOrderTable";
import { DetailPanel } from "@/components/DetailPanel";
import { TopBuildings } from "@/components/TopBuildings";

const LIMIT = 25;

export default function DashboardPage() {
  const [data, setData] = useState<WorkOrdersResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [priority, setPriority] = useState<PriorityBucket | "all">("all");
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/workorders?limit=${LIMIT}`, {
        cache: "no-store",
      });
      if (!res.ok) throw new Error(`Server responded ${res.status}`);
      const json = (await res.json()) as WorkOrdersResponse;
      setData(json);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // Load dashboard data once on mount. The advisory set-state-in-effect rule
    // flags load()'s synchronous setLoading(true); this fetch-on-mount is intended.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  // Esc clears the selection.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSelectedId(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const workOrders = useMemo(() => data?.workOrders ?? [], [data]);
  const counters = useMemo(() => computeCounters(workOrders), [workOrders]);
  const topBuildings = useMemo(
    () => topBuildingsByOpen(workOrders, 5),
    [workOrders],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return workOrders.filter((wo) => {
      if (status === "overdue") {
        if (!isOverdue(wo)) return false;
      } else if (status !== "all") {
        if (normalizeStatus(wo.status) !== status) return false;
      }
      if (priority !== "all" && normalizePriority(wo.priority) !== priority) {
        return false;
      }
      if (q) {
        const hay = [
          wo.title,
          wo.id,
          wo.asset?.name,
          wo.asset?.category,
          wo.location?.locationName,
          wo.location?.address,
          wo.assignee?.name,
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [workOrders, search, status, priority]);

  const selected = useMemo(
    () => workOrders.find((w) => w.id === selectedId) ?? null,
    [workOrders, selectedId],
  );

  const activeCounter: CounterKey | null =
    status === "all"
      ? "total"
      : status === "open"
        ? "open"
        : status === "in_progress"
          ? "in_progress"
          : status === "overdue"
            ? "overdue"
            : null;

  const onCounter = (key: CounterKey) =>
    setStatus(key === "total" ? "all" : (key as StatusFilter));

  const onSelect = (wo: WorkOrder) => setSelectedId(wo.id);

  const onPickBuilding = (name: string) =>
    setSearch((cur) => (cur === name ? "" : name));

  const stages = data?.stages ?? [];
  const canEdit = data?.source === "live";

  const handleUpdated = (updated: WorkOrder) =>
    setData((prev) =>
      prev
        ? {
            ...prev,
            workOrders: prev.workOrders.map((w) =>
              w.id === updated.id ? updated : w,
            ),
          }
        : prev,
    );

  const handleDeleted = (deletedId: string) => {
    setData((prev) =>
      prev
        ? {
            ...prev,
            count: Math.max(0, prev.count - 1),
            workOrders: prev.workOrders.filter((w) => w.id !== deletedId),
          }
        : prev,
    );
    setSelectedId(null);
  };

  return (
    <main className="mx-auto w-full max-w-[1440px] px-4 py-5 sm:px-6 lg:py-7">
      <Header data={data} loading={loading} onRefresh={load} />

      <div className="mt-5">
        <CounterRow counters={counters} active={activeCounter} onSelect={onCounter} />
      </div>

      {data?.notice && <Notice text={data.notice} />}
      {error && (
        <Notice
          text={`Couldn't reach the dashboard API: ${error}`}
          tone="error"
          onRetry={load}
        />
      )}

      <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_22rem] xl:grid-cols-[minmax(0,1fr)_24rem]">
        {/* Left: filters + table */}
        <div className="flex min-w-0 flex-col gap-4">
          <section className="overflow-hidden rounded-[var(--radius-card)] border border-border bg-surface">
            <Filters
              search={search}
              onSearch={setSearch}
              status={status}
              onStatus={setStatus}
              priority={priority}
              onPriority={setPriority}
              resultCount={filtered.length}
              totalCount={workOrders.length}
            />
            {loading && !data ? (
              <TableSkeleton />
            ) : (
              <WorkOrderTable
                workOrders={filtered}
                selectedId={selectedId}
                onSelect={onSelect}
              />
            )}
          </section>

          {/* Top buildings — mobile position (below table) */}
          <div className="lg:hidden">
            <TopBuildings
              buildings={topBuildings}
              activeName={search || null}
              onPick={onPickBuilding}
            />
          </div>
        </div>

        {/* Right: sidebar (desktop) */}
        <aside className="hidden flex-col gap-4 lg:flex">
          <TopBuildings
            buildings={topBuildings}
            activeName={search || null}
            onPick={onPickBuilding}
          />
        </aside>
      </div>

      {/* Detail pop-up — opens on row click, closes on X / Esc / backdrop */}
      {selected && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4"
          role="dialog"
          aria-modal="true"
        >
          <button
            type="button"
            aria-label="Close"
            onClick={() => setSelectedId(null)}
            className="animate-fade absolute inset-0 cursor-default bg-black/60 backdrop-blur-sm"
          />
          <div className="animate-modal relative z-10 flex max-h-[88vh] w-full flex-col overflow-hidden rounded-t-2xl border border-border bg-surface shadow-2xl sm:max-w-lg sm:rounded-[var(--radius-card)]">
            <DetailPanel
              workOrder={selected}
              stages={stages}
              canEdit={canEdit}
              onClose={() => setSelectedId(null)}
              onUpdated={handleUpdated}
              onDeleted={handleDeleted}
            />
          </div>
        </div>
      )}

      <footer className="mt-6 border-t border-border pt-4 text-center text-xs text-subtle">
        Challenge 01 · Work Orders Dashboard — data via the CriticalAsset GraphQL
        API (OAuth2 client credentials, server-side). The City Hacks The State,
        NYC Tech Week 2026.
      </footer>
    </main>
  );
}

// --- Header ----------------------------------------------------------------

function Header({
  data,
  loading,
  onRefresh,
}: {
  data: WorkOrdersResponse | null;
  loading: boolean;
  onRefresh: () => void;
}) {
  return (
    <header className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex items-center gap-3">
        <div className="flex size-10 items-center justify-center rounded-xl bg-energy text-bg shadow-lg shadow-brand/20">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="size-5">
            <path d="M3 21h18M5 21V7l8-4v18M19 21V11l-6-3" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M9 9h0M9 13h0M9 17h0" strokeLinecap="round" />
          </svg>
        </div>
        <div>
          <h1 className="text-lg font-semibold leading-tight text-fg">
            Work Orders <span className="text-energy">Dashboard</span>
          </h1>
          <p className="text-xs text-muted">
            NYC school building portfolio · operator view
          </p>
        </div>
      </div>

      <div className="flex items-center gap-3">
        {data && <SourceBadge data={data} />}
        <button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          className="inline-flex items-center gap-2 rounded-lg border border-border bg-surface px-3 py-2 text-sm font-medium text-fg transition-colors hover:border-border-strong disabled:opacity-50"
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            className={`size-4 ${loading ? "animate-spin" : ""}`}
          >
            <path d="M21 12a9 9 0 1 1-2.6-6.4M21 3v6h-6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          Refresh
        </button>
      </div>
    </header>
  );
}

function SourceBadge({ data }: { data: WorkOrdersResponse }) {
  const time = new Date(data.fetchedAt).toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
  });
  const styles = {
    live: {
      box: "border-completed/30 bg-completed/10 text-completed",
      dot: "bg-completed animate-pulse-dot",
      label: "Live",
    },
    mock: {
      box: "border-progress/30 bg-progress/10 text-progress",
      dot: "bg-progress",
      label: "Sample data",
    },
    error: {
      box: "border-overdue/30 bg-overdue/10 text-overdue",
      dot: "bg-overdue",
      label: "API error",
    },
  }[data.source];
  return (
    <div
      className={`inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-xs ${styles.box}`}
    >
      <span className={`size-2 rounded-full ${styles.dot}`} />
      <span className="font-semibold">{styles.label}</span>
      <span className="text-subtle">·</span>
      <span className="text-muted">
        {data.count} orders · {time}
      </span>
    </div>
  );
}

// --- Notice banner ---------------------------------------------------------

function Notice({
  text,
  tone = "info",
  onRetry,
}: {
  text: string;
  tone?: "info" | "error";
  onRetry?: () => void;
}) {
  const isError = tone === "error" || /failed/i.test(text);
  return (
    <div
      className={`mt-4 flex items-start gap-3 rounded-lg border px-4 py-3 text-sm ${
        isError
          ? "border-overdue/30 bg-overdue/10 text-overdue"
          : "border-progress/30 bg-progress/10 text-progress"
      }`}
    >
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="mt-0.5 size-4 shrink-0">
        <circle cx="12" cy="12" r="9" />
        <path d="M12 8v5M12 16h0" strokeLinecap="round" />
      </svg>
      <span className="flex-1">{text}</span>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="shrink-0 font-medium underline underline-offset-2"
        >
          Retry
        </button>
      )}
    </div>
  );
}

// --- Loading skeleton ------------------------------------------------------

function TableSkeleton() {
  return (
    <div className="divide-y divide-border/60">
      {Array.from({ length: 8 }).map((_, i) => (
        <div key={i} className="flex items-center gap-4 px-4 py-3.5">
          <div className="h-5 w-14 animate-pulse rounded bg-surface-2" />
          <div className="flex-1 space-y-2">
            <div className="h-3.5 w-2/3 animate-pulse rounded bg-surface-2" />
            <div className="h-3 w-1/3 animate-pulse rounded bg-surface-2" />
          </div>
          <div className="h-5 w-20 animate-pulse rounded bg-surface-2" />
          <div className="hidden h-3.5 w-24 animate-pulse rounded bg-surface-2 md:block" />
          <div className="h-3.5 w-16 animate-pulse rounded bg-surface-2" />
        </div>
      ))}
    </div>
  );
}
