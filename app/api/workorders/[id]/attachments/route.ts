// GET  /api/workorders/:id/attachments — list a work order's files
// POST /api/workorders/:id/attachments — upload a file (multipart "file" field)
//
// Upload bytes flow through this server (presign → PUT → confirm) so the token
// never reaches the browser.

import { NextResponse } from "next/server";
import {
  getWorkOrderFiles,
  hasCredentials,
  uploadAttachment,
} from "@/lib/criticalasset";
import { apiError, liveEditGuard } from "@/lib/apiHelpers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BYTES = 10 * 1024 * 1024; // 10 MB

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Ctx) {
  const { id } = await params;
  const mode = (process.env.CA_DATA_MODE ?? "auto").toLowerCase();
  if (mode === "mock" || !hasCredentials()) {
    return NextResponse.json({ attachments: [] });
  }
  try {
    const attachments = await getWorkOrderFiles(id);
    return NextResponse.json({ attachments });
  } catch (err) {
    return apiError(err);
  }
}

export async function POST(request: Request, { params }: Ctx) {
  const guard = liveEditGuard();
  if (guard) return guard;
  const { id } = await params;

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json(
      { error: "Expected multipart/form-data with a 'file' field." },
      { status: 400 },
    );
  }

  const file = form.get("file");
  if (!(file instanceof File)) {
    return NextResponse.json({ error: "No file provided." }, { status: 400 });
  }
  if (file.size === 0) {
    return NextResponse.json({ error: "Empty file." }, { status: 400 });
  }
  if (file.size > MAX_BYTES) {
    return NextResponse.json(
      { error: "File too large (max 10 MB)." },
      { status: 413 },
    );
  }

  try {
    const bytes = Buffer.from(await file.arrayBuffer());
    const attachment = await uploadAttachment(id, {
      name: file.name || "upload",
      type: file.type || "application/octet-stream",
      size: file.size,
      bytes,
    });
    return NextResponse.json({ attachment });
  } catch (err) {
    return apiError(err);
  }
}
