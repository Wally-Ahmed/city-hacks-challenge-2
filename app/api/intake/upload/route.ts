// POST /api/intake/upload — presign + PUT a photo to storage during intake
// (no work order exists yet). Returns a file ref to attach later via submit.

import { NextResponse } from "next/server";
import { CriticalAssetError, presignAndPut } from "@/lib/criticalasset";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BYTES = 10 * 1024 * 1024;

export async function POST(request: Request) {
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
    return NextResponse.json({ error: "File too large (max 10 MB)." }, { status: 413 });
  }
  try {
    const bytes = Buffer.from(await file.arrayBuffer());
    const ref = await presignAndPut({
      name: file.name || "photo",
      type: file.type || "application/octet-stream",
      size: file.size,
      bytes,
    });
    return NextResponse.json({ file: ref });
  } catch (e) {
    const status =
      e instanceof CriticalAssetError && e.status && e.status >= 400 && e.status < 600
        ? e.status
        : 502;
    return NextResponse.json({ error: (e as Error).message }, { status });
  }
}
