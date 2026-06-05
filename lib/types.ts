// Domain types for the CriticalAsset Work Orders dashboard.
//
// The shapes here mirror the GraphQL query the challenge ships:
//
//   query FetchWorkOrders($limit: Int!) {
//     workOrders(limit: $limit) {
//       id title status priority createdAt dueDate
//       asset    { id name category }
//       location { id locationName address }
//       assignee { id name }
//     }
//   }
//
// The raw API may return status/priority in any casing (OPEN, "In Progress",
// in_progress, P1, …). We keep the raw string for display but normalize into
// stable buckets for counting and filtering — see lib/derive.ts.

export interface Asset {
  id: string;
  name: string;
  category: string | null;
}

export interface WorkLocation {
  id: string;
  locationName: string;
  address: string | null;
  /** Optional coordinates — not in the base query, used by the map bonus when present. */
  lat?: number | null;
  lng?: number | null;
}

export interface Assignee {
  id: string;
  name: string;
}

/** A work order exactly as returned by the GraphQL endpoint. */
export interface WorkOrder {
  id: string;
  title: string;
  status: string;
  priority: string;
  description?: string | null;
  createdAt: string; // ISO 8601
  startDate?: string | null; // ISO 8601 or null
  dueDate: string | null; // ISO 8601 or null (the work order's endDate)
  asset: Asset | null;
  location: WorkLocation | null;
  assignee: Assignee | null;
}

/** A selectable work-order stage (status) from masterWorkOrderStages. */
export interface WorkOrderStage {
  id: string;
  name: string;
  colorCode?: string | null;
}

/** A file attached to a work order. */
export interface Attachment {
  id: string;
  fileName: string;
  fileUrl: string;
  mimeType: string | null;
  fileSize: number | null;
}

/** Editable fields for a work-order update (PATCH body → updateWorkOrder). */
export interface WorkOrderUpdate {
  title?: string;
  description?: string | null;
  executionPriority?: string;
  workOrderStageId?: string;
  startDate?: string | null; // epoch-seconds string
  endDate?: string | null; // epoch-seconds string
}

/** Stable status buckets we normalize every raw status into. */
export type StatusBucket =
  | "open"
  | "in_progress"
  | "completed"
  | "on_hold"
  | "cancelled"
  | "unknown";

/** Stable priority buckets we normalize every raw priority into. */
export type PriorityBucket = "critical" | "high" | "medium" | "low" | "unknown";

/** What the /api/workorders route returns to the dashboard. */
export interface WorkOrdersResponse {
  /** Where the data came from so the UI can be honest about it. */
  source: "live" | "mock" | "error";
  /** Human-readable note, e.g. why we fell back to mock data. */
  notice: string | null;
  count: number;
  workOrders: WorkOrder[];
  /** Selectable stages for the status editor (live only; [] in mock/error). */
  stages: WorkOrderStage[];
  /** Echo of the limit that was requested. */
  limit: number;
  /** When the server produced this payload (ISO). */
  fetchedAt: string;
}
