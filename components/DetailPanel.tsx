"use client";

// Detail pop-up content: view a work order, edit it (status/priority/title/
// description/dates), delete it, and view/upload picture attachments.

import { useEffect, useRef, useState } from "react";
import type { Attachment, WorkOrder, WorkOrderStage } from "@/lib/types";
import { dueRelative, formatDate, isOverdue } from "@/lib/derive";
import { OverdueTag, PriorityBadge, StatusBadge } from "@/components/badges";

const PRIORITIES = ["low", "medium", "high", "critical"];

function toDateInput(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toISOString().slice(0, 10);
}
function toEpochSeconds(dateStr: string): string | null {
  if (!dateStr) return null;
  const ms = Date.parse(`${dateStr}T00:00:00Z`);
  return Number.isNaN(ms) ? null : String(Math.floor(ms / 1000));
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 border-b border-border/60 py-2.5 last:border-0">
      <dt className="text-[11px] uppercase tracking-wide text-subtle">{label}</dt>
      <dd className="text-sm text-fg">{children}</dd>
    </div>
  );
}

const fieldClass =
  "w-full rounded-lg border border-border bg-surface-2 px-3 py-2 text-sm text-fg outline-none transition-colors hover:border-border-strong focus:border-brand focus:ring-1 focus:ring-brand/40";

export function DetailPanel({
  workOrder,
  stages,
  canEdit,
  onClose,
  onUpdated,
  onDeleted,
}: {
  workOrder: WorkOrder | null;
  stages: WorkOrderStage[];
  canEdit: boolean;
  onClose: () => void;
  onUpdated: (wo: WorkOrder) => void;
  onDeleted: (id: string) => void;
}) {
  const [mode, setMode] = useState<"view" | "edit">("view");
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [form, setForm] = useState({
    title: "",
    description: "",
    priority: "",
    stageId: "",
    startDate: "",
    dueDate: "",
  });

  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [attLoading, setAttLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [notes, setNotes] = useState<
    { note: string; phone: string; createdAt: string }[]
  >([]);
  const fileRef = useRef<HTMLInputElement>(null);

  const id = workOrder?.id ?? null;

  // Reset + (re)load attachments whenever the selected order changes.
  // Advisory set-state-in-effect: these resets are intentional on id change
  // (a key-based remount would change behavior), so scope the rule off here.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setMode("view");
    setError(null);
    setConfirmDelete(false);
    setAttachments([]);
    setNotes([]);
    if (!id) return;
    let cancelled = false;
    setAttLoading(true);
    fetch(`/api/workorders/${id}/attachments`)
      .then((r) => r.json())
      .then((d) => {
        if (!cancelled) setAttachments((d.attachments as Attachment[]) ?? []);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setAttLoading(false);
      });
    fetch(`/api/workorders/${id}/notes`)
      .then((r) => r.json())
      .then((d) => {
        if (!cancelled) setNotes(d.notes ?? []);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [id]);

  if (!workOrder) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center">
        <div className="flex size-12 items-center justify-center rounded-full border border-border bg-surface-2 text-subtle">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" className="size-6">
            <path d="M9 11l3 3L22 4" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" strokeLinecap="round" />
          </svg>
        </div>
        <div className="text-sm font-medium text-fg">Select a work order</div>
      </div>
    );
  }

  const wo = workOrder;
  const overdue = isOverdue(wo);
  const curStageId = stages.find((s) => s.name === wo.status)?.id ?? "";

  function startEdit() {
    setForm({
      title: wo.title ?? "",
      description: wo.description ?? "",
      priority: (wo.priority ?? "").toLowerCase(),
      stageId: curStageId,
      startDate: toDateInput(wo.startDate),
      dueDate: toDateInput(wo.dueDate),
    });
    setError(null);
    setMode("edit");
  }

  async function save() {
    setSaving(true);
    setError(null);
    const update: Record<string, unknown> = {};
    if (form.title !== (wo.title ?? "")) update.title = form.title;
    if (form.description !== (wo.description ?? "")) update.description = form.description;
    if (form.priority && form.priority !== (wo.priority ?? "").toLowerCase())
      update.executionPriority = form.priority;
    if (form.stageId && form.stageId !== curStageId) update.workOrderStageId = form.stageId;
    if (form.startDate !== toDateInput(wo.startDate))
      update.startDate = toEpochSeconds(form.startDate);
    if (form.dueDate !== toDateInput(wo.dueDate))
      update.endDate = toEpochSeconds(form.dueDate);

    if (Object.keys(update).length === 0) {
      setMode("view");
      setSaving(false);
      return;
    }
    try {
      const res = await fetch(`/api/workorders/${wo.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(update),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? `Update failed (${res.status})`);
      onUpdated(data.workOrder as WorkOrder);
      setMode("view");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function doDelete() {
    setDeleting(true);
    setError(null);
    try {
      const res = await fetch(`/api/workorders/${wo.id}`, { method: "DELETE" });
      const data = await res.json();
      if (!res.ok || data.success === false)
        throw new Error(data.error ?? `Delete failed (${res.status})`);
      onDeleted(wo.id);
    } catch (e) {
      setError((e as Error).message);
      setDeleting(false);
      setConfirmDelete(false);
    }
  }

  async function upload(file: File) {
    setUploading(true);
    setError(null);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch(`/api/workorders/${wo.id}/attachments`, {
        method: "POST",
        body: fd,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? `Upload failed (${res.status})`);
      setAttachments((prev) => [data.attachment as Attachment, ...prev]);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  return (
    <div className="flex h-full flex-col">
      {/* Header */}
      <div className="flex items-start justify-between gap-3 border-b border-border p-4">
        <div className="min-w-0">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <PriorityBadge priority={wo.priority} />
            <StatusBadge status={wo.status} />
            {overdue && <OverdueTag />}
          </div>
          <h2 className="text-base font-semibold leading-snug text-fg">{wo.title}</h2>
          <div className="mt-1 font-mono text-xs text-subtle">{wo.id}</div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close detail panel"
          className="shrink-0 rounded-md p-1.5 text-subtle transition-colors hover:bg-surface-2 hover:text-fg"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="size-4">
            <path d="M18 6 6 18M6 6l12 12" strokeLinecap="round" />
          </svg>
        </button>
      </div>

      {error && (
        <div className="mx-4 mt-3 rounded-lg border border-overdue/30 bg-overdue/10 px-3 py-2 text-xs text-overdue">
          {error}
        </div>
      )}

      {/* Body */}
      <div className="flex-1 overflow-y-auto px-4">
        {mode === "edit" ? (
          <div className="flex flex-col gap-3 py-3">
            <label className="flex flex-col gap-1 text-[11px] uppercase tracking-wide text-subtle">
              Title
              <input
                className={fieldClass}
                value={form.title}
                onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
              />
            </label>
            <label className="flex flex-col gap-1 text-[11px] uppercase tracking-wide text-subtle">
              Description
              <textarea
                rows={3}
                className={`${fieldClass} resize-y`}
                value={form.description}
                onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
              />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="flex flex-col gap-1 text-[11px] uppercase tracking-wide text-subtle">
                Status
                <select
                  className={fieldClass}
                  value={form.stageId}
                  onChange={(e) => setForm((f) => ({ ...f, stageId: e.target.value }))}
                >
                  <option value="">— Unchanged —</option>
                  {stages.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-[11px] uppercase tracking-wide text-subtle">
                Priority
                <select
                  className={`${fieldClass} capitalize`}
                  value={form.priority}
                  onChange={(e) => setForm((f) => ({ ...f, priority: e.target.value }))}
                >
                  {PRIORITIES.map((p) => (
                    <option key={p} value={p} className="capitalize">
                      {p}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-[11px] uppercase tracking-wide text-subtle">
                Start date
                <input
                  type="date"
                  className={fieldClass}
                  value={form.startDate}
                  onChange={(e) => setForm((f) => ({ ...f, startDate: e.target.value }))}
                />
              </label>
              <label className="flex flex-col gap-1 text-[11px] uppercase tracking-wide text-subtle">
                Due date
                <input
                  type="date"
                  className={fieldClass}
                  value={form.dueDate}
                  onChange={(e) => setForm((f) => ({ ...f, dueDate: e.target.value }))}
                />
              </label>
            </div>
          </div>
        ) : (
          <dl>
            {wo.description && <Row label="Description">{wo.description}</Row>}
            <Row label="Asset">
              {wo.asset ? (
                <div className="flex items-center justify-between gap-2">
                  <span>{wo.asset.name}</span>
                  {wo.asset.category && (
                    <span className="rounded-md bg-surface-2 px-2 py-0.5 text-xs text-muted ring-1 ring-inset ring-border">
                      {wo.asset.category}
                    </span>
                  )}
                </div>
              ) : (
                <span className="text-subtle">Unassigned asset</span>
              )}
            </Row>
            <Row label="Building / Location">
              {wo.location ? (
                <div>
                  <div>{wo.location.locationName}</div>
                  {wo.location.address && (
                    <div className="mt-0.5 text-xs text-muted">{wo.location.address}</div>
                  )}
                  <a
                    href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
                      wo.location.address || wo.location.locationName,
                    )}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-1.5 inline-flex items-center gap-1 text-xs font-medium text-cool hover:underline"
                  >
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="size-3.5">
                      <path d="M12 21s-7-5.2-7-11a7 7 0 0 1 14 0c0 5.8-7 11-7 11Z" strokeLinejoin="round" />
                      <circle cx="12" cy="10" r="2.5" />
                    </svg>
                    Open in Maps
                  </a>
                </div>
              ) : (
                <span className="text-subtle">No location</span>
              )}
            </Row>
            <Row label="Assignee">
              {wo.assignee ? (
                wo.assignee.name
              ) : (
                <span className="text-subtle">Unassigned</span>
              )}
            </Row>
            <Row label="Due date">
              <div className="flex items-center justify-between gap-2">
                <span className={overdue ? "text-overdue" : ""}>{formatDate(wo.dueDate)}</span>
                <span className={`text-xs ${overdue ? "text-overdue" : "text-subtle"}`}>
                  {dueRelative(wo.dueDate)}
                </span>
              </div>
            </Row>
            <Row label="Created">{formatDate(wo.createdAt)}</Row>
          </dl>
        )}

        {/* Attachments */}
        <div className="border-t border-border/60 py-3">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-[11px] uppercase tracking-wide text-subtle">
              Attachments{attachments.length ? ` (${attachments.length})` : ""}
            </span>
            {canEdit && (
              <>
                <button
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  disabled={uploading}
                  className="inline-flex items-center gap-1.5 rounded-md border border-border px-2 py-1 text-xs font-medium text-fg transition-colors hover:border-border-strong disabled:opacity-50"
                >
                  {uploading ? (
                    <span className="size-3 animate-spin rounded-full border-2 border-brand border-t-transparent" />
                  ) : (
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="size-3.5">
                      <path d="M12 5v14M5 12h14" strokeLinecap="round" />
                    </svg>
                  )}
                  Upload picture
                </button>
                <input
                  ref={fileRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) upload(f);
                  }}
                />
              </>
            )}
          </div>
          {attLoading ? (
            <div className="text-xs text-subtle">Loading…</div>
          ) : attachments.length === 0 ? (
            <div className="text-xs text-subtle">No attachments yet.</div>
          ) : (
            <div className="grid grid-cols-3 gap-2">
              {attachments.map((a) => {
                const isImg = (a.mimeType ?? "").startsWith("image/");
                return (
                  <a
                    key={a.id}
                    href={a.fileUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    title={a.fileName}
                    className="group relative aspect-square overflow-hidden rounded-lg border border-border bg-surface-2"
                  >
                    {isImg ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={a.fileUrl}
                        alt={a.fileName}
                        className="size-full object-cover transition-transform group-hover:scale-105"
                      />
                    ) : (
                      <span className="flex size-full flex-col items-center justify-center gap-1 p-1 text-center text-[10px] text-muted">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" className="size-5">
                          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" strokeLinejoin="round" />
                          <path d="M14 2v6h6" strokeLinejoin="round" />
                        </svg>
                        <span className="line-clamp-2 break-all">{a.fileName}</span>
                      </span>
                    )}
                  </a>
                );
              })}
            </div>
          )}
        </div>

        {/* Student change-requests — append-only notes from students (read-only here) */}
        <div className="border-t border-border/60 py-3">
          <div className="mb-2 flex items-center gap-1.5">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="size-3.5 text-subtle">
              <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2Z" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <span className="text-[11px] uppercase tracking-wide text-subtle">
              Student notes{notes.length ? ` (${notes.length})` : ""}
            </span>
          </div>
          {notes.length === 0 ? (
            <div className="text-xs text-subtle">No student change-requests yet.</div>
          ) : (
            <ul className="flex flex-col gap-2">
              {notes.map((n, i) => (
                <li
                  key={i}
                  className="rounded-lg border border-border/60 bg-surface-2 px-3 py-2"
                >
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <span className="font-mono text-[11px] text-subtle">{n.phone}</span>
                    <span className="text-[11px] text-subtle">{formatDate(n.createdAt)}</span>
                  </div>
                  <p className="whitespace-pre-wrap text-sm text-fg">{n.note}</p>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {/* Footer actions */}
      <div className="flex items-center justify-between gap-2 border-t border-border p-3">
        {mode === "edit" ? (
          <>
            <button
              type="button"
              onClick={() => setMode("view")}
              disabled={saving}
              className="rounded-lg px-3 py-2 text-sm font-medium text-muted transition-colors hover:bg-surface-2 hover:text-fg disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={save}
              disabled={saving}
              className="inline-flex items-center gap-2 rounded-lg bg-energy px-4 py-2 text-sm font-semibold text-bg transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              {saving && <span className="size-3.5 animate-spin rounded-full border-2 border-bg border-t-transparent" />}
              Save changes
            </button>
          </>
        ) : canEdit ? (
          confirmDelete ? (
            <>
              <span className="text-xs text-overdue">Delete this work order?</span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  disabled={deleting}
                  className="rounded-lg px-3 py-2 text-sm font-medium text-muted hover:text-fg disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={doDelete}
                  disabled={deleting}
                  className="inline-flex items-center gap-2 rounded-lg bg-overdue px-4 py-2 text-sm font-semibold text-bg transition-opacity hover:opacity-90 disabled:opacity-50"
                >
                  {deleting && <span className="size-3.5 animate-spin rounded-full border-2 border-bg border-t-transparent" />}
                  Delete
                </button>
              </div>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-overdue/40 px-3 py-2 text-sm font-medium text-overdue transition-colors hover:bg-overdue/10"
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="size-4">
                  <path d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2m2 0v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                Delete
              </button>
              <button
                type="button"
                onClick={startEdit}
                className="inline-flex items-center gap-2 rounded-lg bg-energy px-4 py-2 text-sm font-semibold text-bg transition-opacity hover:opacity-90"
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="size-4">
                  <path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                Edit order
              </button>
            </>
          )
        ) : (
          <span className="px-1 text-xs text-subtle">
            Editing is available with live data.
          </span>
        )}
      </div>
    </div>
  );
}
