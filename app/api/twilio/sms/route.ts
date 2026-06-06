// POST /api/twilio/sms — inbound SMS (Twilio), same number as voice.
// Handles confirmation replies (YES / CANCEL with an "are you sure?" guard /
// keep-talking) against a pending draft; otherwise runs the OpenAI intake agent
// and replies via TwiML. Voice and SMS share one conversation per phone, so a
// draft started on a call is confirmed here by text.

import { runAgent, type AgentMessage, type ReportProposal } from "@/lib/ai";
import { createWorkOrder, getCompanyUsers } from "@/lib/criticalasset";
import {
  collections,
  linkStudentToOrder,
  normalizePhone,
  type ConversationDoc,
} from "@/lib/mongo";
import { twimlMessage } from "@/lib/twilio";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const YES = /^\s*(yes|y|confirm|submit|approve|ok|okay|yep|yeah)\b/i;
const CANCEL = /^\s*(cancel|discard|delete|stop|nevermind|never mind)\b/i;
const CONFIRM_HINT =
  "Reply YES to submit, CANCEL to discard, or tell me what to change.";

// Voice + SMS share one conversation per phone number.
export const TWILIO_CHANNEL = "twilio" as const;

type Convos = Awaited<ReturnType<typeof collections>>["conversations"];

async function loadConversation(
  phone: string,
): Promise<{ convos: Convos | null; convo: ConversationDoc | null }> {
  try {
    const convos = (await collections()).conversations;
    const convo = await convos.findOne({ phone, channel: TWILIO_CHANNEL });
    return { convos, convo };
  } catch {
    return { convos: null, convo: null };
  }
}

/** Create the work order from a confirmed draft; returns its title. */
export async function commitDraft(
  phone: string,
  draft: ReportProposal,
): Promise<string> {
  let assignee = process.env.DEFAULT_ASSIGNEE_ID;
  if (!assignee) assignee = (await getCompanyUsers())[0]?.id;
  const wo = await createWorkOrder({
    title: draft.title,
    description: draft.report,
    locationId: draft.locationId,
    workOrderType: draft.workOrderType || "corrective_maintenance",
    workOrderServiceCategory: draft.serviceCategory || "general",
    executionPriority: draft.priority || "medium",
    assigneeUserId: assignee,
  });
  await linkStudentToOrder(phone, wo.id);
  return wo.title;
}

export async function POST(request: Request) {
  let from = "";
  let body = "";
  try {
    const form = await request.formData();
    from = String(form.get("From") ?? "");
    body = String(form.get("Body") ?? "").trim();
  } catch {
    return twimlMessage("Sorry, I couldn't read that — please try again.");
  }
  if (!from) return twimlMessage("Missing sender.");
  // Twilio prefixes WhatsApp senders with "whatsapp:"; strip it for identity.
  const phone = normalizePhone(from.replace(/^whatsapp:/, ""));

  const { convos, convo } = await loadConversation(phone);

  // ---- Confirmation flow when a draft is pending ----
  if (convo?.reportDraft) {
    const draft = JSON.parse(convo.reportDraft) as ReportProposal;

    if (YES.test(body)) {
      try {
        const title = await commitDraft(phone, draft);
        await convos?.updateOne(
          { phone, channel: TWILIO_CHANNEL },
          { $set: { reportDraft: null, cancelArmed: false, updatedAt: new Date() } },
        );
        return twimlMessage(
          `Done — your work order “${title}” was submitted. We'll text you as it progresses.`,
        );
      } catch (e) {
        return twimlMessage(`Couldn't submit it: ${(e as Error).message}`);
      }
    }

    if (CANCEL.test(body)) {
      if (convo.cancelArmed) {
        await convos?.updateOne(
          { phone, channel: TWILIO_CHANNEL },
          { $set: { reportDraft: null, cancelArmed: false, updatedAt: new Date() } },
        );
        return twimlMessage("Okay — discarded. Text me anytime to start a new report.");
      }
      await convos?.updateOne(
        { phone, channel: TWILIO_CHANNEL },
        { $set: { cancelArmed: true, updatedAt: new Date() } },
      );
      return twimlMessage(
        "Are you sure you want to discard this report? Reply CANCEL again to discard, or tell me what to change to keep it.",
      );
    }

    // Anything else → keep refining: disarm any pending cancel and run the agent.
    if (convo.cancelArmed) {
      await convos?.updateOne(
        { phone, channel: TWILIO_CHANNEL },
        { $set: { cancelArmed: false, updatedAt: new Date() } },
      );
    }
  }

  // ---- Run the agent over recent history ----
  const history = convo?.messages ?? [];
  const turns = [...history, { role: "user", content: body, at: new Date() }];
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
    const result = await runAgent(apiMessages, { phone, channel: "sms" });
    reply = result.reply || reply;
    if (result.proposal) {
      draft = JSON.stringify(result.proposal);
      reply = `${reply}\n\n${CONFIRM_HINT}`;
    }
  } catch (e) {
    return twimlMessage(`Sorry — ${(e as Error).message}`);
  }

  // ---- Persist the turn (best-effort) ----
  if (convos) {
    try {
      await convos.updateOne(
        { phone, channel: TWILIO_CHANNEL },
        {
          $setOnInsert: {
            conversationId: `tw-${phone}`,
            phone,
            channel: TWILIO_CHANNEL,
            createdAt: new Date(),
          },
          $set: { reportDraft: draft, status: "active", updatedAt: new Date() },
          $push: {
            messages: {
              $each: [
                { role: "user", content: body, at: new Date() },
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

  return twimlMessage(reply);
}
