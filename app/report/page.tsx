"use client";

// Student intake: chat with the AI agent to report a problem, attach photos,
// review/edit the AI-drafted report, and submit → creates a live work order.

import { useEffect, useRef, useState } from "react";

const SERVICE_CATEGORIES = [
  "hvac",
  "electrical",
  "plumbing",
  "architectural",
  "computers_and_telecom",
  "fire_and_life_safety",
  "landscape",
  "security",
  "structural",
  "general",
];
const PRIORITIES = ["low", "medium", "high", "critical"];
const WORK_ORDER_TYPES = [
  "corrective_maintenance",
  "emergency",
  "preventive_maintenance",
  "installation",
];

interface Msg {
  role: "user" | "assistant";
  content: string;
}
interface Proposal {
  title: string;
  report: string;
  serviceCategory: string;
  priority: string;
  locationId: string;
  locationName: string;
  workOrderType: string;
}
interface PresignedFile {
  fileKey: string;
  fileId: string;
  fileName: string;
  contentType: string;
  size: number;
}
interface Photo {
  id: string;
  ref: PresignedFile;
  dataUrl: string;
  mediaType: string;
  base64: string;
  sentToAgent: boolean;
  uploading: boolean;
}

const GREETING =
  "Hi! I'm the CriticalAsset facilities assistant. Tell me what's wrong and where it is — a photo helps too. I'll write it up as a work order for the building team.";

const pretty = (s: string) =>
  s
    .split("_")
    .map((w) => (w === "and" ? "&" : /^(hvac|it)$/.test(w) ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1)))
    .join(" ");

export default function ReportPage() {
  const [messages, setMessages] = useState<Msg[]>([
    { role: "assistant", content: GREETING },
  ]);
  const [input, setInput] = useState("");
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [loading, setLoading] = useState(false);
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const [phone, setPhone] = useState("");
  const [name, setName] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<{ id: string; title: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const fileRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [messages, loading, proposal]);

  async function attachPhoto(file: File) {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const dataUrl: string = await new Promise((res) => {
      const r = new FileReader();
      r.onload = () => res(String(r.result));
      r.readAsDataURL(file);
    });
    const base64 = dataUrl.split(",")[1] ?? "";
    const placeholder: Photo = {
      id,
      ref: { fileKey: "", fileId: "", fileName: file.name, contentType: file.type, size: file.size },
      dataUrl,
      mediaType: file.type || "image/jpeg",
      base64,
      sentToAgent: false,
      uploading: true,
    };
    setPhotos((p) => [...p, placeholder]);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch("/api/intake/upload", { method: "POST", body: fd });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Upload failed");
      setPhotos((p) =>
        p.map((x) => (x.id === id ? { ...x, ref: data.file, uploading: false } : x)),
      );
    } catch (e) {
      setError((e as Error).message);
      setPhotos((p) => p.filter((x) => x.id !== id));
    }
  }

  async function send() {
    const text = input.trim();
    const pending = photos.filter((p) => !p.sentToAgent);
    if ((!text && pending.length === 0) || loading) return;

    const userMsg: Msg = {
      role: "user",
      content: text || "(attached a photo)",
    };
    const next = [...messages, userMsg];
    setMessages(next);
    setInput("");
    setLoading(true);
    setError(null);

    // History must start with a user turn (drop the leading greeting).
    const firstUser = next.findIndex((m) => m.role === "user");
    const apiMessages = firstUser >= 0 ? next.slice(firstUser) : next;

    try {
      const res = await fetch("/api/intake/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: apiMessages,
          images: pending.map((p) => ({ mediaType: p.mediaType, data: p.base64 })),
          phone: phone || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? `Chat failed (${res.status})`);
      setPhotos((p) => p.map((x) => ({ ...x, sentToAgent: true })));
      setMessages((m) => [...m, { role: "assistant", content: data.reply || "…" }]);
      if (data.proposal) setProposal(data.proposal as Proposal);
    } catch (e) {
      setError((e as Error).message);
      setMessages((m) => [
        ...m,
        { role: "assistant", content: "Sorry — something went wrong. Try again?" },
      ]);
    } finally {
      setLoading(false);
    }
  }

  async function submit() {
    if (!proposal || submitting) return;
    if (!phone.trim()) {
      setError("Please add a phone number so we can text you updates.");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch("/api/intake/submit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          proposal,
          phone,
          name: name || undefined,
          fileUploads: photos.filter((p) => p.ref.fileKey).map((p) => p.ref),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? `Submit failed (${res.status})`);
      setResult({ id: data.workOrder.id, title: data.workOrder.title });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  if (result) {
    return (
      <main className="mx-auto flex min-h-dvh w-full max-w-xl flex-col items-center justify-center gap-4 px-5 py-10 text-center">
        <div className="flex size-16 items-center justify-center rounded-2xl bg-energy text-bg shadow-lg shadow-brand/20">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" className="size-8">
            <path d="M20 6 9 17l-5-5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </div>
        <h1 className="text-xl font-semibold text-fg">Report submitted</h1>
        <p className="max-w-sm text-sm text-muted">
          Your work order <span className="font-medium text-fg">“{result.title}”</span> is now with
          the building team. We&apos;ll text <span className="font-medium text-fg">{phone}</span> as
          it progresses.
        </p>
        <div className="rounded-lg border border-border bg-surface px-3 py-2 font-mono text-xs text-subtle">
          {result.id}
        </div>
        <button
          type="button"
          onClick={() => {
            setResult(null);
            setProposal(null);
            setMessages([{ role: "assistant", content: GREETING }]);
            setPhotos([]);
            setInput("");
          }}
          className="mt-2 rounded-lg border border-border bg-surface px-4 py-2 text-sm font-medium text-fg hover:border-border-strong"
        >
          Report another problem
        </button>
      </main>
    );
  }

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-2xl flex-col px-4 py-4 sm:py-6">
      {/* Header */}
      <header className="mb-3 flex items-center gap-3">
        <div className="flex size-9 items-center justify-center rounded-xl bg-energy text-bg shadow-lg shadow-brand/20">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="size-5">
            <path d="M3 21h18M5 21V7l8-4v18M19 21V11l-6-3" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </div>
        <div>
          <h1 className="text-base font-semibold leading-tight text-fg">
            Report a <span className="text-energy">Problem</span>
          </h1>
          <p className="text-xs text-muted">CriticalAsset facilities · we&apos;ll make it a work order</p>
        </div>
      </header>

      {/* Chat */}
      <div
        ref={scrollRef}
        className="flex-1 space-y-3 overflow-y-auto rounded-[var(--radius-card)] border border-border bg-surface p-4"
      >
        {messages.map((m, i) => (
          <div key={i} className={`flex ${m.role === "user" ? "justify-end" : "justify-start"}`}>
            <div
              className={`max-w-[85%] whitespace-pre-wrap rounded-2xl px-3.5 py-2 text-sm ${
                m.role === "user"
                  ? "rounded-br-sm bg-energy text-bg"
                  : "rounded-bl-sm bg-surface-2 text-fg ring-1 ring-inset ring-border"
              }`}
            >
              {m.content}
            </div>
          </div>
        ))}
        {loading && (
          <div className="flex justify-start">
            <div className="rounded-2xl rounded-bl-sm bg-surface-2 px-3.5 py-2.5 ring-1 ring-inset ring-border">
              <span className="flex gap-1">
                <span className="size-1.5 animate-bounce rounded-full bg-subtle [animation-delay:-0.2s]" />
                <span className="size-1.5 animate-bounce rounded-full bg-subtle [animation-delay:-0.1s]" />
                <span className="size-1.5 animate-bounce rounded-full bg-subtle" />
              </span>
            </div>
          </div>
        )}

        {/* Editable report card */}
        {proposal && (
          <ReportCard
            proposal={proposal}
            setProposal={setProposal}
            phone={phone}
            setPhone={setPhone}
            name={name}
            setName={setName}
            photos={photos}
            submitting={submitting}
            onSubmit={submit}
          />
        )}
      </div>

      {error && (
        <div className="mt-2 rounded-lg border border-overdue/30 bg-overdue/10 px-3 py-2 text-xs text-overdue">
          {error}
        </div>
      )}

      {/* Photo thumbnails */}
      {photos.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-2">
          {photos.map((p) => (
            <div key={p.id} className="relative size-14 overflow-hidden rounded-lg border border-border">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={p.dataUrl} alt={p.ref.fileName} className="size-full object-cover" />
              {p.uploading && (
                <span className="absolute inset-0 flex items-center justify-center bg-bg/60">
                  <span className="size-4 animate-spin rounded-full border-2 border-brand border-t-transparent" />
                </span>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Input bar */}
      <div className="mt-2 flex items-end gap-2">
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          className="flex size-11 shrink-0 items-center justify-center rounded-xl border border-border bg-surface text-muted transition-colors hover:border-border-strong hover:text-fg"
          aria-label="Attach photo"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="size-5">
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) attachPhoto(f);
            if (fileRef.current) fileRef.current.value = "";
          }}
        />
        <textarea
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              send();
            }
          }}
          rows={1}
          placeholder="Describe the problem…"
          className="max-h-32 flex-1 resize-none rounded-xl border border-border bg-surface px-3.5 py-2.5 text-sm text-fg placeholder:text-subtle outline-none focus:border-brand focus:ring-1 focus:ring-brand/40"
        />
        <button
          type="button"
          onClick={send}
          disabled={loading}
          className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-energy text-bg transition-opacity hover:opacity-90 disabled:opacity-50"
          aria-label="Send"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="size-5">
            <path d="M22 2 11 13M22 2l-7 20-4-9-9-4 20-7Z" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      </div>
    </main>
  );
}

function ReportCard({
  proposal,
  setProposal,
  phone,
  setPhone,
  name,
  setName,
  photos,
  submitting,
  onSubmit,
}: {
  proposal: Proposal;
  setProposal: (p: Proposal) => void;
  phone: string;
  setPhone: (v: string) => void;
  name: string;
  setName: (v: string) => void;
  photos: Photo[];
  submitting: boolean;
  onSubmit: () => void;
}) {
  const upd = (patch: Partial<Proposal>) => setProposal({ ...proposal, ...patch });
  const field =
    "w-full rounded-lg border border-border bg-surface-2 px-3 py-2 text-sm text-fg outline-none focus:border-brand focus:ring-1 focus:ring-brand/40";
  const label = "text-[11px] uppercase tracking-wide text-subtle";

  return (
    <div className="rounded-[var(--radius-card)] border border-brand/40 bg-surface-2 p-4 ring-1 ring-brand/20">
      <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-energy">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="size-4">
          <path d="M9 11l3 3L22 4M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        Your work order — review &amp; submit
      </div>

      <div className="flex flex-col gap-3">
        <label className="flex flex-col gap-1">
          <span className={label}>Title</span>
          <input className={field} value={proposal.title} onChange={(e) => upd({ title: e.target.value })} />
        </label>
        <label className="flex flex-col gap-1">
          <span className={label}>Report</span>
          <textarea rows={4} className={`${field} resize-y`} value={proposal.report} onChange={(e) => upd({ report: e.target.value })} />
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className="flex flex-col gap-1">
            <span className={label}>Category</span>
            <select className={`${field} capitalize`} value={proposal.serviceCategory} onChange={(e) => upd({ serviceCategory: e.target.value })}>
              {SERVICE_CATEGORIES.map((c) => (
                <option key={c} value={c}>{pretty(c)}</option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className={label}>Priority</span>
            <select className={`${field} capitalize`} value={proposal.priority} onChange={(e) => upd({ priority: e.target.value })}>
              {PRIORITIES.map((p) => (
                <option key={p} value={p}>{p}</option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className={label}>Type</span>
            <select className={`${field} capitalize`} value={proposal.workOrderType} onChange={(e) => upd({ workOrderType: e.target.value })}>
              {WORK_ORDER_TYPES.map((t) => (
                <option key={t} value={t}>{pretty(t)}</option>
              ))}
            </select>
          </label>
          <div className="flex flex-col gap-1">
            <span className={label}>Location</span>
            <div className={`${field} truncate text-muted`}>{proposal.locationName || "—"}</div>
          </div>
        </div>

        {photos.length > 0 && (
          <div className="text-xs text-subtle">
            {photos.length} photo{photos.length === 1 ? "" : "s"} will be attached.
          </div>
        )}

        <div className="grid grid-cols-2 gap-3 border-t border-border pt-3">
          <label className="flex flex-col gap-1">
            <span className={label}>Your phone (for updates)</span>
            <input className={field} value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+1 555 123 4567" inputMode="tel" />
          </label>
          <label className="flex flex-col gap-1">
            <span className={label}>Name (optional)</span>
            <input className={field} value={name} onChange={(e) => setName(e.target.value)} />
          </label>
        </div>

        <button
          type="button"
          onClick={onSubmit}
          disabled={submitting}
          className="inline-flex items-center justify-center gap-2 rounded-lg bg-energy px-4 py-2.5 text-sm font-semibold text-bg transition-opacity hover:opacity-90 disabled:opacity-50"
        >
          {submitting && <span className="size-4 animate-spin rounded-full border-2 border-bg border-t-transparent" />}
          Submit work order
        </button>
      </div>
    </div>
  );
}
