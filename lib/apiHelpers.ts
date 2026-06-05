// Shared helpers for the work-order write routes (server-only).

import { NextResponse } from "next/server";
import { CriticalAssetError, hasCredentials } from "@/lib/criticalasset";

/**
 * Writes only make sense against the live API. Returns a 409 response when the
 * server is in mock mode or has no credentials, otherwise null (proceed).
 */
export function liveEditGuard(): NextResponse | null {
  const mode = (process.env.CA_DATA_MODE ?? "auto").toLowerCase();
  if (mode === "mock") {
    return NextResponse.json(
      { error: "Editing is disabled in mock mode (CA_DATA_MODE=mock)." },
      { status: 409 },
    );
  }
  if (!hasCredentials()) {
    return NextResponse.json(
      { error: "Editing requires CriticalAsset credentials in .env.local." },
      { status: 409 },
    );
  }
  return null;
}

/** Turn an error into a JSON response, preserving a sensible HTTP status. */
export function apiError(err: unknown): NextResponse {
  const status =
    err instanceof CriticalAssetError &&
    err.status &&
    err.status >= 400 &&
    err.status < 600
      ? err.status
      : 502;
  const message = err instanceof Error ? err.message : "Unexpected error";
  return NextResponse.json({ error: message }, { status });
}
