// GET /api/workorders?limit=25[&mock=1]
//
// The dashboard's only data source. Runs server-side so the Client Secret never
// reaches the browser. Returns live data when credentials are configured,
// otherwise (or on a live failure) falls back to the sample portfolio with an
// honest `source` + `notice` so the UI never lies about what it's showing.

import { NextResponse } from "next/server";
import {
  CriticalAssetError,
  fetchWorkOrders,
  hasCredentials,
} from "@/lib/criticalasset";
import { buildMockWorkOrders } from "@/lib/mockData";
import type { WorkOrderStage, WorkOrdersResponse } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic"; // never cache; always fresh

// Generic stages so the status editor has options even in mock mode.
const MOCK_STAGES: WorkOrderStage[] = [
  { id: "todo", name: "To Do" },
  { id: "in_progress", name: "In Progress" },
  { id: "on_hold", name: "On Hold" },
  { id: "done", name: "Done" },
];

function clampLimit(raw: string | null): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return 25;
  return Math.min(100, Math.max(1, Math.trunc(n)));
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const limit = clampLimit(url.searchParams.get("limit"));
  const forceMock = url.searchParams.get("mock") === "1";
  // auto (default): live when configured, else sample data.
  // mock: always local sample data, never touches the network.
  // live: always attempt the live API (surfaces config errors).
  const mode = (process.env.CA_DATA_MODE ?? "auto").toLowerCase();
  const now = new Date();

  const mock = (notice: string | null): WorkOrdersResponse => {
    const workOrders = buildMockWorkOrders(now).slice(0, limit);
    return {
      source: "mock",
      notice,
      count: workOrders.length,
      workOrders,
      stages: MOCK_STAGES,
      limit,
      fetchedAt: now.toISOString(),
    };
  };

  if (mode === "mock") {
    // Explicit local/offline mode: never touch the network. The "Sample data"
    // badge already communicates the source, so no notice banner is needed.
    return NextResponse.json(mock(null));
  }

  if (forceMock) {
    return NextResponse.json(mock("Showing sample data (mock mode requested)."));
  }

  if (mode !== "live" && !hasCredentials()) {
    return NextResponse.json(
      mock(
        "No CriticalAsset credentials configured — showing sample data. Add CA_CLIENT_ID and CA_CLIENT_SECRET to .env.local for live data.",
      ),
    );
  }

  try {
    const { workOrders, stages } = await fetchWorkOrders(limit);
    const body: WorkOrdersResponse = {
      source: "live",
      notice: null,
      count: workOrders.length,
      workOrders,
      stages,
      limit,
      fetchedAt: now.toISOString(),
    };
    return NextResponse.json(body);
  } catch (err) {
    const message =
      err instanceof CriticalAssetError
        ? err.message
        : `Unexpected error contacting CriticalAsset: ${(err as Error).message}`;
    const hint = !process.env.CA_SUBDOMAIN
      ? " Set CA_SUBDOMAIN to your CriticalAsset workspace — api.criticalasset.com is a placeholder with no /oauth/token or /api route."
      : "";
    const notice = `Live fetch failed — ${message}${hint}`;

    if (mode === "live") {
      // Explicit live mode is strict: surface the error, never show sample data.
      const body: WorkOrdersResponse = {
        source: "error",
        notice,
        count: 0,
        workOrders: [],
        stages: [],
        limit,
        fetchedAt: now.toISOString(),
      };
      return NextResponse.json(body);
    }
    // auto mode stays graceful: fall back to sample data, but say exactly why.
    return NextResponse.json(mock(notice));
  }
}
