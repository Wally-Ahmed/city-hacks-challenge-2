// Server-only client for the CriticalAsset API.
//
// This deployment is GraphQL end-to-end on the workspace host (<host>/api):
//   1. Auth  — `applicationClientCredentialsToken` mutation -> access token
//   2. Data  — `workOrders(limit:)` query (a WorkOrderConnection)
//
// (The flyer's REST `POST /oauth/token` form flow doesn't exist here; the real
// API does client-credentials as a GraphQL mutation.) The Client Secret is read
// from the environment and never leaves this process. Import only from server
// code (route handlers / server components) — never a "use client" file.

import type {
  Attachment,
  WorkOrder,
  WorkOrderStage,
  WorkOrderUpdate,
} from "@/lib/types";

// CriticalAsset binds every application to your workspace host, so the API lives
// at https://<host>.criticalasset.com/api — NOT the bare api.criticalasset.com
// on the flyer. CA_SUBDOMAIN accepts a bare label ("acme") or a full host/URL
// ("https://330e21.stg.criticalasset.com"). CA_API_URL overrides outright.
function normalizeHost(raw: string | undefined): string | null {
  const host = raw
    ?.trim()
    .replace(/^https?:\/\//, "")
    .replace(/\/.*$/, "");
  if (!host) return null;
  return host.includes("criticalasset.com") ? host : `${host}.criticalasset.com`;
}

const WORKSPACE_HOST = normalizeHost(process.env.CA_SUBDOMAIN);
const API_URL =
  process.env.CA_API_URL ??
  (WORKSPACE_HOST
    ? `https://${WORKSPACE_HOST}/api`
    : "https://api.criticalasset.com/api");
// Optional: only request specific scopes if explicitly set; otherwise the token
// carries whatever scopes the application was granted in the Developer Console.
const SCOPES = process.env.CA_SCOPES?.trim() || null;

/** True when the server has enough configured to attempt a live call. */
export function hasCredentials(): boolean {
  return Boolean(process.env.CA_CLIENT_ID && process.env.CA_CLIENT_SECRET);
}

export class CriticalAssetError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = "CriticalAssetError";
  }
}

// --- GraphQL transport -----------------------------------------------------

interface GraphQLResponse<T> {
  data?: T;
  errors?: { message: string; extensions?: { code?: string } }[];
}

async function postGraphQL<T>(
  query: string,
  variables: Record<string, unknown>,
  token?: string,
): Promise<{ status: number; json: GraphQLResponse<T> }> {
  let res: Response;
  try {
    res = await fetch(API_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ query, variables }),
      cache: "no-store",
    });
  } catch (e) {
    throw new CriticalAssetError(
      `Could not reach the API (${API_URL}): ${(e as Error).message}`,
    );
  }

  if (res.status === 429) {
    const retryAfter = Number(res.headers.get("retry-after")) || undefined;
    throw new CriticalAssetError(
      "Rate limited by CriticalAsset (429). Backing off.",
      429,
      retryAfter,
    );
  }

  const text = await res.text();
  let json: GraphQLResponse<T> = {};
  try {
    json = JSON.parse(text) as GraphQLResponse<T>;
  } catch {
    if (!res.ok) {
      throw new CriticalAssetError(
        `API returned HTTP ${res.status} at ${API_URL}. ${clean(text)}`.trim(),
        res.status,
      );
    }
  }
  return { status: res.status, json };
}

function isAuthError(json: GraphQLResponse<unknown>, status: number): boolean {
  if (status === 401) return true;
  return Boolean(
    json.errors?.some((e) =>
      ["UNAUTHENTICATED", "UNAUTHORIZED"].includes(e.extensions?.code ?? ""),
    ),
  );
}

// --- Auth (client-credentials mutation) ------------------------------------

const TOKEN_MUTATION = /* GraphQL */ `
  mutation AppToken($input: ApplicationClientCredentialsInput!) {
    applicationClientCredentialsToken(input: $input) {
      accessToken
      expiresIn
      tokenType
    }
  }
`;

interface CachedToken {
  accessToken: string;
  expiresAt: number; // epoch ms
}
let cached: CachedToken | null = null;
let inFlight: Promise<string> | null = null;
const EXPIRY_BUFFER_MS = 60_000;

async function requestToken(): Promise<string> {
  const clientId = process.env.CA_CLIENT_ID;
  const clientSecret = process.env.CA_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    throw new CriticalAssetError(
      "Missing CA_CLIENT_ID / CA_CLIENT_SECRET. Add them to .env.local.",
    );
  }

  const input: Record<string, string> = { clientId, clientSecret };
  if (SCOPES) input.scope = SCOPES;

  const { status, json } = await postGraphQL<{
    applicationClientCredentialsToken: {
      accessToken: string;
      expiresIn: number;
      tokenType: string;
    };
  }>(TOKEN_MUTATION, { input });

  if (json.errors?.length) {
    throw new CriticalAssetError(
      `Authentication failed: ${json.errors.map((e) => e.message).join("; ")}`,
      status,
    );
  }
  const tok = json.data?.applicationClientCredentialsToken;
  if (!tok?.accessToken) {
    throw new CriticalAssetError(
      `Authentication response had no access token (HTTP ${status}).`,
      status,
    );
  }

  cached = {
    accessToken: tok.accessToken,
    expiresAt: Date.now() + (tok.expiresIn ?? 3600) * 1000,
  };
  return cached.accessToken;
}

/** Return a valid bearer token, reusing the cached one until it nears expiry. */
async function getAccessToken(forceRefresh = false): Promise<string> {
  if (!forceRefresh && cached && cached.expiresAt - EXPIRY_BUFFER_MS > Date.now()) {
    return cached.accessToken;
  }
  if (forceRefresh) cached = null;
  if (!inFlight) {
    inFlight = requestToken().finally(() => {
      inFlight = null;
    });
  }
  return inFlight;
}

// --- Work orders -----------------------------------------------------------

// Shared work-order selection. NB: we take `userIds` (not `users { … }`) —
// the staging users resolver crashes on a missing `phone` column.
const WO_FIELDS = /* GraphQL */ `
  id
  title
  description
  executionPriority
  severity
  startDate
  endDate
  createdAt
  workOrderServiceCategory
  workOrderStage { id name }
  location { id locationName address coordinates }
  workOrderAssets { asset { id name } }
  workOrderAssignments { userIds }
`;

const WORK_ORDERS_QUERY = /* GraphQL */ `
  query FetchWorkOrders($limit: Int) {
    workOrders(limit: $limit) { totalCount nodes { ${WO_FIELDS} } }
  }
`;
const UPDATE_WO_MUTATION = /* GraphQL */ `
  mutation UpdateWorkOrder($input: UpdateWorkOrderInput!) {
    updateWorkOrder(input: $input) { ${WO_FIELDS} }
  }
`;
const DELETE_WO_MUTATION = /* GraphQL */ `
  mutation DeleteWorkOrder($id: ID!) { deleteWorkOrder(id: $id) }
`;
const FILES_QUERY = /* GraphQL */ `
  query WorkOrderFiles($id: ID!) {
    getFilesByBelongsTo(belongsToType: WORK_ORDER, belongsToId: $id) {
      id file_name file_url mime_type file_size
    }
  }
`;
const GENERATE_UPLOAD_MUTATION = /* GraphQL */ `
  mutation GenerateUploadUrl($input: GenerateUploadUrlInput!) {
    generateUploadUrl(input: $input) { uploadUrl fileKey fileId }
  }
`;
const CONFIRM_UPLOAD_MUTATION = /* GraphQL */ `
  mutation ConfirmUpload($input: ConfirmUploadInput!) {
    confirmUpload(input: $input) { id file_name file_url mime_type file_size }
  }
`;
const CREATE_WO_MUTATION = /* GraphQL */ `
  mutation CreateWorkOrder($input: CreateWorkOrderInput!) {
    createWorkOrder(input: $input) { ${WO_FIELDS} }
  }
`;
const LOCATIONS_QUERY = /* GraphQL */ `
  { locations { id locationName address } }
`;
const COMPANY_USERS_QUERY = /* GraphQL */ `
  { companyUsers { id email } }
`;

interface RawNode {
  id: string;
  title: string;
  description?: string | null;
  executionPriority?: string | null;
  severity?: string | null;
  startDate?: string | null;
  endDate?: string | null;
  createdAt: string;
  workOrderServiceCategory?: string | null;
  workOrderStage?: { id: string; name: string } | null;
  location?: {
    id: string;
    locationName: string;
    address?: string | null;
    coordinates?: string | null;
  } | null;
  workOrderAssets?: { asset?: { id: string; name: string } | null }[] | null;
  // `users { … }` is avoided: the staging API's user resolver crashes on a
  // missing `phone` column, so we take the scalar userIds instead.
  workOrderAssignments?: { userIds?: string[] | null }[] | null;
}

interface WorkOrdersData {
  workOrders: { totalCount: number; nodes: RawNode[] };
}

/** Map the live GraphQL node onto the dashboard's WorkOrder shape. */
function mapNode(n: RawNode): WorkOrder {
  const asset = n.workOrderAssets?.find((wa) => wa.asset)?.asset ?? null;
  const userIds = n.workOrderAssignments?.flatMap((a) => a.userIds ?? []) ?? [];
  const category = prettyCategory(n.workOrderServiceCategory);
  const coords = parseCoordinates(n.location?.coordinates);
  return {
    id: n.id,
    title: n.title,
    // The work order's stage IS its status (Open / In Progress / …).
    status: n.workOrderStage?.name ?? "",
    priority: n.executionPriority ?? n.severity ?? "",
    description: n.description ?? null,
    createdAt: toIso(n.createdAt) ?? n.createdAt,
    startDate: toIso(n.startDate),
    dueDate: toIso(n.endDate),
    asset: asset ? { id: asset.id, name: asset.name, category } : null,
    location: n.location
      ? {
          id: n.location.id,
          locationName: n.location.locationName,
          address: n.location.address ?? null,
          lat: coords?.lat ?? null,
          lng: coords?.lng ?? null,
        }
      : null,
    // Names need the broken users resolver; surface the assignment by id count.
    assignee: userIds.length
      ? {
          id: userIds[0],
          name:
            userIds.length > 1
              ? `${userIds.length} assignees`
              : `User ${userIds[0].slice(0, 8)}`,
        }
      : null,
  };
}

/**
 * Run an authenticated GraphQL operation: attach the cached token, refresh once
 * on an auth error, and surface scope (403) / GraphQL errors clearly.
 */
async function authedGraphQL<T>(
  query: string,
  variables: Record<string, unknown>,
): Promise<T> {
  let token = await getAccessToken();
  let { status, json } = await postGraphQL<T>(query, variables, token);

  if (isAuthError(json, status)) {
    token = await getAccessToken(true);
    ({ status, json } = await postGraphQL<T>(query, variables, token));
  }

  if (json.errors?.length) {
    const forbidden = json.errors.some(
      (e) => e.extensions?.code === "FORBIDDEN" || status === 403,
    );
    throw new CriticalAssetError(
      (forbidden
        ? "Forbidden — the application is missing a required scope. Add the " +
          "needed scope (e.g. workorders:write for edits) in the Developer Console. "
        : "") + `GraphQL error: ${json.errors.map((e) => e.message).join("; ")}`,
      status,
    );
  }
  if (!json.data) {
    throw new CriticalAssetError(`Empty API response (HTTP ${status}).`, status);
  }
  return json.data;
}

/**
 * Fetch work orders from the live API, plus the distinct stages present in the
 * portfolio. (`masterWorkOrderStages` is gated to user sessions, not application
 * tokens, so we derive the selectable stages — with real IDs — from the orders.)
 */
export async function fetchWorkOrders(
  limit = 25,
): Promise<{ workOrders: WorkOrder[]; stages: WorkOrderStage[] }> {
  const data = await authedGraphQL<WorkOrdersData>(WORK_ORDERS_QUERY, { limit });
  const nodes = data.workOrders?.nodes ?? [];
  const stageMap = new Map<string, WorkOrderStage>();
  for (const n of nodes) {
    if (n.workOrderStage) {
      stageMap.set(n.workOrderStage.id, {
        id: n.workOrderStage.id,
        name: n.workOrderStage.name,
      });
    }
  }
  return { workOrders: nodes.map(mapNode), stages: [...stageMap.values()] };
}

/** Update a work order; `update` carries only the fields that changed. */
export async function updateWorkOrder(
  id: string,
  update: WorkOrderUpdate,
): Promise<WorkOrder> {
  const input: Record<string, unknown> = { id };
  for (const [k, v] of Object.entries(update)) {
    if (v !== undefined) input[k] = v;
  }
  const data = await authedGraphQL<{ updateWorkOrder: RawNode }>(
    UPDATE_WO_MUTATION,
    { input },
  );
  return mapNode(data.updateWorkOrder);
}

/** Delete a work order. Returns true on success. */
export async function deleteWorkOrder(id: string): Promise<boolean> {
  const data = await authedGraphQL<{ deleteWorkOrder: boolean }>(
    DELETE_WO_MUTATION,
    { id },
  );
  return Boolean(data.deleteWorkOrder);
}

interface RawFile {
  id: string;
  file_name: string;
  file_url: string;
  mime_type?: string | null;
  file_size?: number | null;
}
function mapFile(f: RawFile): Attachment {
  return {
    id: f.id,
    fileName: f.file_name,
    fileUrl: f.file_url,
    mimeType: f.mime_type ?? null,
    fileSize: f.file_size ?? null,
  };
}

/** List the files attached to a work order. */
export async function getWorkOrderFiles(
  workOrderId: string,
): Promise<Attachment[]> {
  const data = await authedGraphQL<{ getFilesByBelongsTo: RawFile[] }>(
    FILES_QUERY,
    { id: workOrderId },
  );
  return (data.getFilesByBelongsTo ?? []).map(mapFile);
}

/**
 * Upload a file and attach it to a work order: presign → PUT bytes → confirm.
 * Bytes flow through this server, so the token never reaches the browser.
 */
export async function uploadAttachment(
  workOrderId: string,
  file: { name: string; type: string; size: number; bytes: Buffer },
): Promise<Attachment> {
  const contentType = file.type || "application/octet-stream";

  const gen = await authedGraphQL<{
    generateUploadUrl: { uploadUrl: string; fileKey: string; fileId: string };
  }>(GENERATE_UPLOAD_MUTATION, {
    input: { fileName: file.name, contentType },
  });
  const { uploadUrl, fileKey } = gen.generateUploadUrl;

  const put = await fetch(uploadUrl, {
    method: "PUT",
    headers: { "Content-Type": contentType },
    body: new Uint8Array(file.bytes), // Buffer → BodyInit-compatible view
  });
  if (!put.ok) {
    throw new CriticalAssetError(
      `Upload to storage failed (HTTP ${put.status}).`,
      put.status,
    );
  }

  const conf = await authedGraphQL<{ confirmUpload: RawFile }>(
    CONFIRM_UPLOAD_MUTATION,
    {
      input: {
        fileKey,
        fileName: file.name,
        contentType,
        size: file.size,
        belongsToType: "WORK_ORDER",
        belongsToId: workOrderId,
      },
    },
  );
  return mapFile(conf.confirmUpload);
}

// --- create / locations / users (for the student intake flow) --------------

export interface CALocation {
  id: string;
  locationName: string;
  address: string | null;
}
export interface CompanyUser {
  id: string;
  email: string;
}
export interface PresignedFile {
  fileKey: string;
  fileId: string;
  fileName: string;
  contentType: string;
  size: number;
}
export interface CreateWorkOrderArgs {
  title: string;
  description?: string;
  locationId: string;
  workOrderType: string; // corrective_maintenance | emergency | …
  workOrderServiceCategory: string; // hvac | electrical | …
  executionPriority?: string; // low | medium | high | critical
  startDate?: string; // ISO 8601; defaults to now
  endDate?: string; // ISO 8601; defaults to now + 30 days (the work order's due date)
  assigneeUserId?: string;
  fileUploads?: { fileKey: string; fileName: string; contentType: string; size: number }[];
  attachments?: string[];
}

/** All locations in the workspace (to map a student's "where" → locationId). */
export async function getLocations(): Promise<CALocation[]> {
  const d = await authedGraphQL<{
    locations: { id: string; locationName: string; address?: string | null }[];
  }>(LOCATIONS_QUERY, {});
  return (d.locations ?? []).map((l) => ({
    id: l.id,
    locationName: l.locationName,
    address: l.address ?? null,
  }));
}

/** Company users — used to pick a default assignee for new work orders. */
export async function getCompanyUsers(): Promise<CompanyUser[]> {
  const d = await authedGraphQL<{ companyUsers: { id: string; email: string }[] }>(
    COMPANY_USERS_QUERY,
    {},
  );
  return (d.companyUsers ?? []).map((u) => ({ id: u.id, email: u.email }));
}

/**
 * Presign + PUT a file to storage WITHOUT confirming (no work order exists yet
 * during intake). Returns the fileKey to attach later via createWorkOrder.
 */
export async function presignAndPut(file: {
  name: string;
  type: string;
  size: number;
  bytes: Buffer;
}): Promise<PresignedFile> {
  const contentType = file.type || "application/octet-stream";
  const gen = await authedGraphQL<{
    generateUploadUrl: { uploadUrl: string; fileKey: string; fileId: string };
  }>(GENERATE_UPLOAD_MUTATION, { input: { fileName: file.name, contentType } });
  const { uploadUrl, fileKey, fileId } = gen.generateUploadUrl;
  const put = await fetch(uploadUrl, {
    method: "PUT",
    headers: { "Content-Type": contentType },
    body: new Uint8Array(file.bytes),
  });
  if (!put.ok) {
    throw new CriticalAssetError(
      `Upload to storage failed (HTTP ${put.status}).`,
      put.status,
    );
  }
  return { fileKey, fileId, fileName: file.name, contentType, size: file.size };
}

/** Create a work order (used by the student intake). Returns the mapped order. */
export async function createWorkOrder(
  args: CreateWorkOrderArgs,
): Promise<WorkOrder> {
  const assigneeId = args.assigneeUserId ?? process.env.DEFAULT_ASSIGNEE_ID;
  const now = new Date();
  const input: Record<string, unknown> = {
    title: args.title,
    description: args.description,
    locationId: args.locationId,
    workOrderType: args.workOrderType,
    workOrderServiceCategory: args.workOrderServiceCategory,
    executionPriority: args.executionPriority,
    // Schedule: starts now, due in 30 days. CriticalAsset's work-order due date
    // IS endDate (it's surfaced as dueDate when read back).
    startDate: args.startDate ?? now.toISOString(),
    endDate:
      args.endDate ??
      new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000).toISOString(),
    workOrderAssignments: assigneeId
      ? [{ userIds: [assigneeId], assignmentType: "responsible" }]
      : [],
    fileUploads: args.fileUploads,
    attachments: args.attachments,
  };
  for (const k of Object.keys(input)) {
    if (input[k] === undefined) delete input[k];
  }
  const d = await authedGraphQL<{ createWorkOrder: RawNode }>(CREATE_WO_MUTATION, {
    input,
  });
  return mapNode(d.createWorkOrder);
}

// --- helpers ---------------------------------------------------------------

/** Normalize a date value (ISO string or Unix epoch in seconds/ms) to ISO. */
function toIso(v: string | number | null | undefined): string | null {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  if (!s) return null;
  if (/^\d+$/.test(s)) {
    const n = Number(s);
    // <= 11 digits → seconds; otherwise milliseconds.
    const ms = s.length <= 11 ? n * 1000 : n;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/** "fire_and_life_safety" -> "Fire & Life Safety"; "hvac" -> "HVAC". */
function prettyCategory(c?: string | null): string | null {
  if (!c) return null;
  return c
    .split("_")
    .map((w) =>
      w === "and" ? "&" : /^(hvac|it)$/.test(w) ? w.toUpperCase() : w.charAt(0).toUpperCase() + w.slice(1),
    )
    .join(" ");
}

/** Best-effort parse of Location.coordinates (JSON, "lat,lng", or WKT POINT). */
function parseCoordinates(c?: string | null): { lat: number; lng: number } | null {
  if (!c) return null;
  try {
    const j = JSON.parse(c);
    if (Array.isArray(j) && j.length >= 2) {
      const lng = Number(j[0]);
      const lat = Number(j[1]);
      if (Number.isFinite(lat) && Number.isFinite(lng)) return { lat, lng };
    } else if (j && typeof j === "object") {
      const lat = Number(j.lat ?? j.latitude);
      const lng = Number(j.lng ?? j.lon ?? j.longitude);
      if (Number.isFinite(lat) && Number.isFinite(lng)) return { lat, lng };
    }
  } catch {
    /* not JSON */
  }
  const wkt = c.match(/POINT\s*\(\s*(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s*\)/i);
  if (wkt) return { lng: Number(wkt[1]), lat: Number(wkt[2]) };
  const parts = c.split(",").map((x) => Number(x.trim()));
  if (parts.length === 2 && parts.every((n) => Number.isFinite(n))) {
    return { lat: parts[0], lng: parts[1] };
  }
  return null;
}

/** Strip HTML/whitespace from an error body so notices stay one-liners. */
function clean(s: string): string {
  return s
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 160);
}
