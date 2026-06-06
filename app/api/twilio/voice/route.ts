// POST /api/twilio/voice — inbound voice call (Twilio), same number as SMS.
// Turn-based: Twilio <Gather input="speech"> transcribes each utterance and posts
// SpeechResult here; we run the OpenAI agent and reply with <Say>, then gather
// again. The agent proposes a work order; the caller CONFIRMS BY VOICE on the
// call — say "yes" to submit, "cancel" to discard (with an are-you-sure guard),
// or just keep talking to change it. Voice + SMS share one conversation per
// phone, so a draft is ALSO confirmable by text via /api/twilio/sms.

import { runAgent, type AgentMessage, type ReportProposal } from "@/lib/ai";
import { createWorkOrder, getCompanyUsers } from "@/lib/criticalasset";
import {
  collections,
  linkStudentToOrder,
  normalizePhone,
  type ConversationDoc,
} from "@/lib/mongo";
import { twimlSayAndGather } from "@/lib/twilio";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ACTION = "/api/twilio/voice";
const TWILIO_CHANNEL = "twilio" as const;
const GREETING =
  "Hi! You've reached the CriticalAsset facilities assistant. Tell me what's wrong and where it is, and I'll write it up as a work order.";

const YES = /^\s*(yes|yeah|yep|yup|sure|correct|confirm|submit|go ahead|do it|sounds good)\b/i;
const CANCEL = /^\s*(cancel|discard|delete|never ?mind|forget it|scrap it)\b/i;

type Convos = Awaited<ReturnType<typeof collections>>["conversations"];

/** Create the work order from a confirmed draft; returns its title. */
async function commitDraft(phone: string, draft: ReportProposal): Promise<string> {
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

/** Best-effort append of a user/assistant turn (used on confirmation branches). */
async function appendTurn(
  convos: Convos | null,
  phone: string,
  userText: string,
  assistantText: string,
): Promise<void> {
  if (!convos) return;
  try {
    await convos.updateOne(
      { phone, channel: TWILIO_CHANNEL },
      {
        $set: { updatedAt: new Date() },
        $push: {
          messages: {
            $each: [
              { role: "user", content: userText, at: new Date() },
              { role: "assistant", content: assistantText, at: new Date() },
            ],
          },
        },
      },
    );
  } catch {
    /* best-effort */
  }
}

export async function POST(request: Request) {
  let from = "";
  let speech = "";
  try {
    const form = await request.formData();
    from = String(form.get("From") ?? "");
    speech = String(form.get("SpeechResult") ?? "").trim();
  } catch {
    return twimlSayAndGather("Sorry, I didn't catch that. Please say it again.", ACTION);
  }
  if (!from) {
    return twimlSayAndGather(
      "Sorry, I couldn't identify your number. Please call again.",
      ACTION,
    );
  }
  const phone = normalizePhone(from);

  // Load the shared voice+SMS conversation for this phone.
  let convos: Convos | null = null;
  let convo: ConversationDoc | null = null;
  try {
    convos = (await collections()).conversations;
    convo = await convos.findOne({ phone, channel: TWILIO_CHANNEL });
  } catch {
    convos = null;
  }

  // Call just connected (no speech yet) → greet, or reprompt mid-call.
  if (!speech) {
    return twimlSayAndGather(
      convo?.messages?.length ? "Sorry, I didn't catch that — could you say it again?" : GREETING,
      ACTION,
    );
  }

  // ---- A draft is pending → confirm by voice (yes / cancel+are-you-sure / change) ----
  if (convo?.reportDraft) {
    const draft = JSON.parse(convo.reportDraft) as ReportProposal;

    if (YES.test(speech)) {
      try {
        const title = await commitDraft(phone, draft);
        await convos?.updateOne(
          { phone, channel: TWILIO_CHANNEL },
          { $set: { reportDraft: null, cancelArmed: false, updatedAt: new Date() } },
        );
        await appendTurn(convos, phone, speech, `Submitted work order: ${title}`);
        return twimlSayAndGather(
          `Done. Your work order, ${title}, has been submitted, and the team will follow up. Is there anything else? If not, you can hang up.`,
          ACTION,
        );
      } catch (e) {
        return twimlSayAndGather(
          `Sorry, I couldn't submit it: ${(e as Error).message}. Would you like to try again?`,
          ACTION,
        );
      }
    }

    if (CANCEL.test(speech)) {
      if (convo.cancelArmed) {
        await convos?.updateOne(
          { phone, channel: TWILIO_CHANNEL },
          { $set: { reportDraft: null, cancelArmed: false, updatedAt: new Date() } },
        );
        await appendTurn(convos, phone, speech, "Discarded the draft report.");
        return twimlSayAndGather(
          "Okay, I've discarded it. Tell me if there's another issue, or you can hang up.",
          ACTION,
        );
      }
      await convos?.updateOne(
        { phone, channel: TWILIO_CHANNEL },
        { $set: { cancelArmed: true, updatedAt: new Date() } },
      );
      return twimlSayAndGather(
        "Are you sure you want to discard this report? Say cancel again to discard, or tell me what you'd like to change.",
        ACTION,
      );
    }

    // Otherwise → a change request: disarm any pending cancel and re-run the agent.
    if (convo.cancelArmed) {
      await convos?.updateOne(
        { phone, channel: TWILIO_CHANNEL },
        { $set: { cancelArmed: false, updatedAt: new Date() } },
      );
    }
  }

  // ---- Run the agent over recent history + this utterance ----
  const history = convo?.messages ?? [];
  const turns = [...history, { role: "user", content: speech, at: new Date() }];
  const recent = turns.slice(-20);
  const firstUser = recent.findIndex((m) => m.role === "user");
  const apiMessages: AgentMessage[] = (firstUser >= 0 ? recent.slice(firstUser) : recent).map(
    (m): AgentMessage =>
      m.role === "assistant"
        ? { role: "assistant", content: m.content }
        : { role: "user", content: m.content },
  );

  let reply = "Could you tell me a little more?";
  let draft: string | null = convo?.reportDraft ?? null;
  try {
    const result = await runAgent(apiMessages, { phone, channel: "voice" });
    reply = result.reply || reply;
    if (result.proposal) {
      // Confirm BY VOICE on the call — no SMS dependency.
      draft = JSON.stringify(result.proposal);
      reply = `${reply} To submit this work order, say yes. Or tell me what you'd like to change.`;
    }
  } catch (e) {
    return twimlSayAndGather(
      `Sorry, something went wrong: ${(e as Error).message}. Please try again.`,
      ACTION,
    );
  }

  // Persist the turn (best-effort).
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
                { role: "user", content: speech, at: new Date() },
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

  return twimlSayAndGather(reply, ACTION);
}
