// PATCH /api/workorders/:id  — update a work order
// DELETE /api/workorders/:id — delete a work order
//
// Server-side so the token/secret never reach the browser. Live-only (mock mode
// and missing credentials are rejected with 409).

import { NextResponse } from "next/server";
import { deleteWorkOrder, updateWorkOrder } from "@/lib/criticalasset";
import { apiError, liveEditGuard } from "@/lib/apiHelpers";
import { getStudentByOrder, recordNotification } from "@/lib/mongo";
import { sendSms } from "@/lib/twilio";
import { sendMessage } from "@/lib/telegram";
import type { WorkOrder, WorkOrderUpdate } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** Best-effort: notify the linked student on their real channel when their order changes. */
async function notifyStudent(wo: WorkOrder): Promise<void> {
  try {
    const student = await getStudentByOrder(wo.id);
    if (!student?.phone) return;
    const text = `Update on your request “${wo.title}”: it's now ${wo.status || "updated"}.`;
    // student.phone is either a real phone ('+1') for voice/SMS students, or a
    // Telegram chat id (all digits, no leading '+') for Telegram students.
    const r = student.phone.startsWith("+")
      ? await sendSms(student.phone, text) // best-effort; may not deliver on a trial/toll-free number
      : await sendMessage(student.phone, text);
    if (r.ok) await recordNotification(wo.id, student.phone, text, wo.status);
  } catch {
    /* notifications never block the operator's edit */
  }
}

const ALLOWED: (keyof WorkOrderUpdate)[] = [
  "title",
  "description",
  "executionPriority",
  "workOrderStageId",
  "startDate",
  "endDate",
];

export async function PATCH(request: Request, { params }: Ctx) {
  const guard = liveEditGuard();
  if (guard) return guard;
  const { id } = await params;

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  // Whitelist the editable fields.
  const update: WorkOrderUpdate = {};
  const body = (raw ?? {}) as Record<string, unknown>;
  for (const key of ALLOWED) {
    if (body[key] !== undefined) {
      (update as Record<string, unknown>)[key] = body[key];
    }
  }
  if (Object.keys(update).length === 0) {
    return NextResponse.json({ error: "No editable fields provided." }, { status: 400 });
  }

  try {
    const workOrder = await updateWorkOrder(id, update);
    await notifyStudent(workOrder); // best-effort WhatsApp to the linked student
    return NextResponse.json({ workOrder });
  } catch (err) {
    return apiError(err);
  }
}

export async function DELETE(_request: Request, { params }: Ctx) {
  const guard = liveEditGuard();
  if (guard) return guard;
  const { id } = await params;
  try {
    const success = await deleteWorkOrder(id);
    return NextResponse.json({ success });
  } catch (err) {
    return apiError(err);
  }
}
