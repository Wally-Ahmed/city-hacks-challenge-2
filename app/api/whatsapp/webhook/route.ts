// POST /api/whatsapp/webhook — inbound WhatsApp (Twilio) for two-way intake.
// Twilio posts form-encoded { From, Body }. We run the same agent over the
// per-phone conversation stored in Mongo and reply with TwiML. A proposed
// report is confirmed by the student replying "YES".

import { runAgent, type ReportProposal, type AgentMessage } from "@/lib/ai";
import { createWorkOrder, getCompanyUsers } from "@/lib/criticalasset";
import {
  collections,
  linkStudentToOrder,
  normalizePhone,
  type ConversationDoc,
} from "@/lib/mongo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function twiml(message: string): Response {
  const esc = message
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  return new Response(
    `<?xml version="1.0" encoding="UTF-8"?><Response><Message>${esc}</Message></Response>`,
    { headers: { "Content-Type": "text/xml" } },
  );
}

const AFFIRMATIVE = /^\s*(yes|y|confirm|submit|send|ok|okay)\b/i;

export async function POST(request: Request) {
  let from = "";
  let bodyText = "";
  try {
    const form = await request.formData();
    from = String(form.get("From") ?? "");
    bodyText = String(form.get("Body") ?? "").trim();
  } catch {
    return twiml("Sorry, I couldn't read that message.");
  }
  if (!from) return twiml("Missing sender.");
  const phone = normalizePhone(from.replace(/^whatsapp:/, ""));

  // Load (or start) this phone's conversation. Degrade to stateless on error.
  let convo: ConversationDoc | null = null;
  let convos: Awaited<ReturnType<typeof collections>>["conversations"] | null = null;
  try {
    convos = (await collections()).conversations;
    convo =
      (await convos.findOne({ phone, channel: "whatsapp" })) ??
      ({
        conversationId: `wa-${phone}`,
        phone,
        channel: "whatsapp",
        messages: [],
        reportDraft: null,
        status: "active",
        createdAt: new Date(),
        updatedAt: new Date(),
      } satisfies ConversationDoc);
  } catch {
    convo = null;
  }

  // Pending proposal + an affirmative reply → create the work order.
  if (convo?.reportDraft && AFFIRMATIVE.test(bodyText)) {
    try {
      const proposal = JSON.parse(convo.reportDraft) as ReportProposal;
      let assignee = process.env.DEFAULT_ASSIGNEE_ID;
      if (!assignee) assignee = (await getCompanyUsers())[0]?.id;
      const wo = await createWorkOrder({
        title: proposal.title,
        description: proposal.report,
        locationId: proposal.locationId,
        workOrderType: proposal.workOrderType || "corrective_maintenance",
        workOrderServiceCategory: proposal.serviceCategory || "general",
        executionPriority: proposal.priority || "medium",
        assigneeUserId: assignee,
      });
      await linkStudentToOrder(phone, wo.id);
      if (convos) {
        await convos.updateOne(
          { phone, channel: "whatsapp" },
          { $set: { reportDraft: null, status: "active", updatedAt: new Date() } },
        );
      }
      return twiml(
        `Done — your work order “${wo.title}” was created. We'll text you as it progresses.`,
      );
    } catch (e) {
      return twiml(`Couldn't create the order: ${(e as Error).message}`);
    }
  }

  // Otherwise: run the agent over the conversation history.
  const history = convo?.messages ?? [];
  const turns = [...history, { role: "user", content: bodyText, at: new Date() }];
  const recent = turns.slice(-20);
  const firstUser = recent.findIndex((m) => m.role === "user");
  const apiMessages: AgentMessage[] = (firstUser >= 0 ? recent.slice(firstUser) : recent).map(
    (m): AgentMessage =>
      m.role === "assistant"
        ? { role: "assistant", content: m.content }
        : { role: "user", content: m.content },
  );

  let reply = "Thanks — tell me a bit more?";
  let draft: string | null = convo?.reportDraft ?? null;
  try {
    const result = await runAgent(apiMessages, { phone, channel: "whatsapp" });
    reply = result.reply || reply;
    if (result.proposal) {
      draft = JSON.stringify(result.proposal);
      reply = `${reply}\n\nReply YES to submit this work order, or tell me what to change.`;
    }
  } catch (e) {
    return twiml(`Sorry — ${(e as Error).message}`);
  }

  // Persist the turn (best-effort).
  if (convos) {
    try {
      await convos.updateOne(
        { phone, channel: "whatsapp" },
        {
          $setOnInsert: {
            conversationId: `wa-${phone}`,
            phone,
            channel: "whatsapp",
            createdAt: new Date(),
          },
          $set: { reportDraft: draft, status: "active", updatedAt: new Date() },
          $push: {
            messages: {
              $each: [
                { role: "user", content: bodyText, at: new Date() },
                { role: "assistant", content: reply, at: new Date() },
              ],
            },
          },
        },
        { upsert: true },
      );
    } catch {
      /* stateless fallback */
    }
  }

  return twiml(reply);
}
