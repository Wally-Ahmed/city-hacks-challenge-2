// GET  /api/workorders/:id/notes — student change-requests for an order
// POST /api/workorders/:id/notes — append a change-request (note and/or photo)
//
// Append-only by design: students add context/photos; nothing is ever removed.

import { NextResponse } from "next/server";
import { CriticalAssetError, uploadAttachment } from "@/lib/criticalasset";
import {
  addChangeRequest,
  getChangeRequests,
  normalizePhone,
} from "@/lib/mongo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Ctx) {
  const { id } = await params;
  try {
    const notes = await getChangeRequests(id);
    return NextResponse.json({
      notes: notes.map((n) => ({
        note: n.note,
        phone: n.phone,
        fileIds: n.fileIds,
        createdAt: n.createdAt,
      })),
    });
  } catch {
    return NextResponse.json({ notes: [] }); // Mongo down → no notes to show
  }
}

export async function POST(request: Request, { params }: Ctx) {
  const { id } = await params;
  const contentType = request.headers.get("content-type") ?? "";

  let phone = "";
  let note = "";
  let file: File | null = null;

  if (contentType.includes("multipart/form-data")) {
    const form = await request.formData();
    phone = String(form.get("phone") ?? "");
    note = String(form.get("note") ?? "");
    const f = form.get("file");
    if (f instanceof File && f.size > 0) file = f;
  } else {
    try {
      const b = (await request.json()) as { phone?: string; note?: string };
      phone = String(b.phone ?? "");
      note = String(b.note ?? "");
    } catch {
      return NextResponse.json({ error: "Invalid body." }, { status: 400 });
    }
  }

  if (!phone) {
    return NextResponse.json({ error: "Phone is required." }, { status: 400 });
  }
  if (!note && !file) {
    return NextResponse.json(
      { error: "Provide a note or a photo." },
      { status: 400 },
    );
  }

  const fileIds: string[] = [];
  try {
    if (file) {
      const bytes = Buffer.from(await file.arrayBuffer());
      const att = await uploadAttachment(id, {
        name: file.name || "photo",
        type: file.type || "application/octet-stream",
        size: file.size,
        bytes,
      });
      fileIds.push(att.id);
    }
    await addChangeRequest({
      workOrderId: id,
      phone: normalizePhone(phone),
      note: note || "(added a photo)",
      fileIds,
    });
    return NextResponse.json({ ok: true, fileIds });
  } catch (e) {
    const status =
      e instanceof CriticalAssetError && e.status && e.status >= 400 && e.status < 600
        ? e.status
        : 502;
    return NextResponse.json({ error: (e as Error).message }, { status });
  }
}
