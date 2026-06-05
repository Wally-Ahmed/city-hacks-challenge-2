// POST /api/intake/submit — create the work order from the (possibly edited)
// report and link the student (phone ↔ workOrderId) in Mongo.
// Body: { proposal, phone, name?, fileUploads?: PresignedFile[] }

import { NextResponse } from "next/server";
import {
  CriticalAssetError,
  createWorkOrder,
  getCompanyUsers,
} from "@/lib/criticalasset";
import { linkStudentToOrder } from "@/lib/mongo";
import type { ReportProposal } from "@/lib/ai";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface FileUpload {
  fileKey: string;
  fileName: string;
  contentType: string;
  size: number;
}

export async function POST(request: Request) {
  let body: {
    proposal?: ReportProposal;
    phone?: string;
    name?: string;
    fileUploads?: FileUpload[];
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });
  }

  const { proposal, phone, name, fileUploads } = body;
  if (!proposal?.title || !proposal.locationId) {
    return NextResponse.json(
      { error: "Report needs a title and a resolved location." },
      { status: 400 },
    );
  }
  if (!phone) {
    return NextResponse.json(
      { error: "A phone number is required for follow-up." },
      { status: 400 },
    );
  }

  try {
    let assigneeUserId = process.env.DEFAULT_ASSIGNEE_ID;
    if (!assigneeUserId) {
      const users = await getCompanyUsers();
      assigneeUserId = users[0]?.id;
    }

    const workOrder = await createWorkOrder({
      title: proposal.title,
      description: proposal.report,
      locationId: proposal.locationId,
      workOrderType: proposal.workOrderType || "corrective_maintenance",
      workOrderServiceCategory: proposal.serviceCategory || "general",
      executionPriority: proposal.priority || "medium",
      assigneeUserId,
      fileUploads: Array.isArray(fileUploads)
        ? fileUploads.map((f) => ({
            fileKey: f.fileKey,
            fileName: f.fileName,
            contentType: f.contentType,
            size: f.size,
          }))
        : undefined,
    });

    // Link the student. Best-effort: a Mongo outage shouldn't fail the order.
    let linked = true;
    try {
      await linkStudentToOrder(phone, workOrder.id, name ?? null);
    } catch {
      linked = false;
    }

    return NextResponse.json({ workOrder, linked });
  } catch (e) {
    const status =
      e instanceof CriticalAssetError && e.status && e.status >= 400 && e.status < 600
        ? e.status
        : 502;
    return NextResponse.json({ error: (e as Error).message }, { status });
  }
}
