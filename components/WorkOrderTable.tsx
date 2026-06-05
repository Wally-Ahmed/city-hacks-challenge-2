// The filterable work-order table. One row per order, click to open the detail
// panel. Shows every required field: title, status, priority, asset, location,
// due date (with an overdue marker).

import type { WorkOrder } from "@/lib/types";
import { dueRelative, formatDate, isOverdue } from "@/lib/derive";
import { OverdueTag, PriorityBadge, StatusBadge } from "@/components/badges";

export function WorkOrderTable({
  workOrders,
  selectedId,
  onSelect,
}: {
  workOrders: WorkOrder[];
  selectedId: string | null;
  onSelect: (wo: WorkOrder) => void;
}) {
  if (workOrders.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center gap-2 px-6 py-16 text-center">
        <div className="text-sm font-medium text-fg">No work orders match</div>
        <div className="text-xs text-subtle">
          Try clearing filters or widening your search.
        </div>
      </div>
    );
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-sm">
        <thead>
          <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-subtle">
            <th className="px-4 py-2.5 font-medium">Priority</th>
            <th className="px-4 py-2.5 font-medium">Work Order</th>
            <th className="px-4 py-2.5 font-medium">Status</th>
            <th className="hidden px-4 py-2.5 font-medium md:table-cell">Building</th>
            <th className="px-4 py-2.5 font-medium">Due</th>
          </tr>
        </thead>
        <tbody>
          {workOrders.map((wo) => {
            const overdue = isOverdue(wo);
            const selected = wo.id === selectedId;
            return (
              <tr
                key={wo.id}
                onClick={() => onSelect(wo)}
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onSelect(wo);
                  }
                }}
                className={`cursor-pointer border-b border-border/60 outline-none transition-colors ${
                  selected
                    ? "bg-brand/10"
                    : "hover:bg-surface-2 focus-visible:bg-surface-2"
                }`}
              >
                <td className="px-4 py-3 align-top">
                  <PriorityBadge priority={wo.priority} />
                </td>
                <td className="px-4 py-3">
                  <div className="font-medium text-fg">{wo.title}</div>
                  <div className="mt-0.5 flex items-center gap-1.5 text-xs text-muted">
                    <span className="font-mono text-subtle">{wo.id}</span>
                    {wo.asset && (
                      <>
                        <span className="text-subtle">·</span>
                        <span>{wo.asset.name}</span>
                      </>
                    )}
                  </div>
                  {/* Building on mobile, where the column is hidden */}
                  {wo.location && (
                    <div className="mt-0.5 text-xs text-subtle md:hidden">
                      {wo.location.locationName}
                    </div>
                  )}
                </td>
                <td className="px-4 py-3 align-top">
                  <StatusBadge status={wo.status} />
                </td>
                <td className="hidden px-4 py-3 align-top text-muted md:table-cell">
                  {wo.location?.locationName ?? "—"}
                </td>
                <td className="px-4 py-3 align-top whitespace-nowrap">
                  <div className={overdue ? "text-overdue" : "text-fg"}>
                    {formatDate(wo.dueDate)}
                  </div>
                  <div className="mt-0.5 flex items-center gap-1.5 text-xs">
                    {overdue ? (
                      <OverdueTag />
                    ) : (
                      <span className="text-subtle">{dueRelative(wo.dueDate)}</span>
                    )}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
