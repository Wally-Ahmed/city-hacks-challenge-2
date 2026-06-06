// POST /api/telegram/webhook — inbound Telegram updates for two-way intake.
// A student messages the bot; we run the OpenAI agent over a per-chat Mongo
// conversation and reply via the Bot API. When the agent proposes a work order
// we show inline buttons (Yes / Cancel / Keep talking); a WRITE only commits
// after the student taps (or types) Yes. Cancel asks "are you sure?" first.
//
// Telegram has no phone number, so the chat id is the student's identity key
// (stored in the same `phone` field the other channels use).

import { runAgent, type AgentMessage, type ReportProposal } from "@/lib/ai";
import { createWorkOrder, getCompanyUsers } from "@/lib/criticalasset";
import { collections, linkStudentToOrder, type ConversationDoc } from "@/lib/mongo";
import {
  answerCallbackQuery,
  inlineKeyboard,
  sendMessage,
  sendTyping,
} from "@/lib/telegram";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CHANNEL = "telegram" as const;
const GREETING =
  "Hi! I'm the CriticalAsset facilities assistant. Tell me what's broken and where it is (building + room) and I'll file a work order. Describe it in your own words.";

const PROPOSE_KB = inlineKeyboard([
  [
    { text: "✅ Yes, submit", callback_data: "wo_yes" },
    { text: "✖️ Cancel", callback_data: "wo_cancel" },
  ],
  [{ text: "💬 Keep talking", callback_data: "wo_keep" }],
]);
const ARE_YOU_SURE_KB = inlineKeyboard([
  [
    { text: "Yes, discard", callback_data: "wo_cancel_yes" },
    { text: "No, keep it", callback_data: "wo_cancel_no" },
  ],
]);

const YES = /^\s*(yes|y|confirm|submit|approve|ok|okay|yep|yeah)\b/i;
const CANCEL = /^\s*(cancel|discard|delete|stop|nevermind|never mind)\b/i;

// --- Telegram update shapes (only the fields we use) ---
interface TgChat {
  id: number;
}
interface TgMessage {
  chat?: TgChat;
  text?: string;
  caption?: string;
  voice?: unknown;
  audio?: unknown;
}
interface TgCallbackQuery {
  id: string;
  data?: string;
  message?: TgMessage;
}
interface TgUpdate {
  message?: TgMessage;
  callback_query?: TgCallbackQuery;
}

type Convos = Awaited<ReturnType<typeof collections>>["conversations"];

async function loadConversation(
  identity: string,
): Promise<{ convos: Convos | null; convo: ConversationDoc | null }> {
  try {
    const convos = (await collections()).conversations;
    const convo = await convos.findOne({ phone: identity, channel: CHANNEL });
    return { convos, convo };
  } catch {
    return { convos: null, convo: null };
  }
}

/** Create the work order from a confirmed draft; returns its title. */
async function commitDraft(
  identity: string,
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
  await linkStudentToOrder(identity, wo.id);
  return wo.title;
}

async function doCommit(
  chatId: number,
  identity: string,
  draft: ReportProposal,
  convos: Convos | null,
): Promise<void> {
  try {
    const title = await commitDraft(identity, draft);
    await convos?.updateOne(
      { phone: identity, channel: CHANNEL },
      { $set: { reportDraft: null, cancelArmed: false, updatedAt: new Date() } },
    );
    await sendMessage(
      chatId,
      `✅ Done — your work order “${title}” was submitted. I’ll message you with status updates.`,
    );
  } catch (e) {
    await sendMessage(chatId, `Couldn’t submit it: ${(e as Error).message}`);
  }
}

async function doDiscard(
  chatId: number,
  identity: string,
  convos: Convos | null,
): Promise<void> {
  await convos?.updateOne(
    { phone: identity, channel: CHANNEL },
    { $set: { reportDraft: null, cancelArmed: false, updatedAt: new Date() } },
  );
  await sendMessage(
    chatId,
    "Okay — discarded. Message me anytime to start a new report.",
  );
}

async function handleMessage(msg: TgMessage): Promise<void> {
  const chatId = msg.chat?.id;
  if (!chatId) return;
  const identity = String(chatId);
  const text = (msg.text ?? msg.caption ?? "").trim();

  if (msg.voice || msg.audio) {
    await sendMessage(
      chatId,
      "I can't listen to voice notes yet — please type your request and I'll help.",
    );
    return;
  }
  if (!text || text === "/start") {
    await sendMessage(chatId, GREETING);
    return;
  }

  await sendTyping(chatId);
  const { convos, convo } = await loadConversation(identity);

  // A draft is pending → handle typed Yes/Cancel (the buttons are the main path).
  if (convo?.reportDraft) {
    const pending = JSON.parse(convo.reportDraft) as ReportProposal;
    if (YES.test(text)) {
      await doCommit(chatId, identity, pending, convos);
      return;
    }
    if (CANCEL.test(text)) {
      if (convo.cancelArmed) {
        await doDiscard(chatId, identity, convos);
      } else {
        await convos?.updateOne(
          { phone: identity, channel: CHANNEL },
          { $set: { cancelArmed: true, updatedAt: new Date() } },
        );
        await sendMessage(
          chatId,
          "Are you sure you want to discard this report?",
          ARE_YOU_SURE_KB,
        );
      }
      return;
    }
    if (convo.cancelArmed) {
      await convos?.updateOne(
        { phone: identity, channel: CHANNEL },
        { $set: { cancelArmed: false, updatedAt: new Date() } },
      );
    }
    // otherwise fall through: treat as a refinement and re-run the agent.
  }

  const history = convo?.messages ?? [];
  const turns = [...history, { role: "user", content: text, at: new Date() }];
  const recent = turns.slice(-20);
  const firstUser = recent.findIndex((m) => m.role === "user");
  const apiMessages: AgentMessage[] = (
    firstUser >= 0 ? recent.slice(firstUser) : recent
  ).map((m): AgentMessage =>
    m.role === "assistant"
      ? { role: "assistant", content: m.content }
      : { role: "user", content: m.content },
  );

  let reply = "Thanks — tell me a bit more?";
  let draft: string | null = convo?.reportDraft ?? null;
  let proposed = false;
  try {
    const result = await runAgent(apiMessages, { phone: identity, channel: CHANNEL });
    reply = result.reply || reply;
    if (result.proposal) {
      draft = JSON.stringify(result.proposal);
      proposed = true;
    }
  } catch (e) {
    await sendMessage(chatId, `Sorry — ${(e as Error).message}`);
    return;
  }

  if (convos) {
    try {
      await convos.updateOne(
        { phone: identity, channel: CHANNEL },
        {
          $setOnInsert: {
            conversationId: `tg-${identity}`,
            phone: identity,
            channel: CHANNEL,
            createdAt: new Date(),
          },
          $set: { reportDraft: draft, status: "active", updatedAt: new Date() },
          $push: {
            messages: {
              $each: [
                { role: "user", content: text, at: new Date() },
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

  await sendMessage(chatId, reply, proposed ? PROPOSE_KB : undefined);
}

async function handleCallback(cq: TgCallbackQuery): Promise<void> {
  const chatId = cq.message?.chat?.id;
  await answerCallbackQuery(cq.id);
  if (!chatId) return;
  const identity = String(chatId);
  const { convos, convo } = await loadConversation(identity);
  const draft = convo?.reportDraft
    ? (JSON.parse(convo.reportDraft) as ReportProposal)
    : null;

  switch (cq.data) {
    case "wo_yes":
      if (!draft) {
        await sendMessage(
          chatId,
          "That request expired — tell me the issue again and I'll redo it.",
        );
        return;
      }
      await doCommit(chatId, identity, draft, convos);
      return;
    case "wo_cancel":
      await convos?.updateOne(
        { phone: identity, channel: CHANNEL },
        { $set: { cancelArmed: true, updatedAt: new Date() } },
      );
      await sendMessage(
        chatId,
        "Are you sure you want to discard this report?",
        ARE_YOU_SURE_KB,
      );
      return;
    case "wo_cancel_yes":
      await doDiscard(chatId, identity, convos);
      return;
    case "wo_cancel_no":
    case "wo_keep":
      await convos?.updateOne(
        { phone: identity, channel: CHANNEL },
        { $set: { cancelArmed: false, updatedAt: new Date() } },
      );
      await sendMessage(
        chatId,
        "Sure — tell me what you’d like to add or change.",
      );
      return;
    default:
      return;
  }
}

export async function POST(request: Request): Promise<Response> {
  let update: TgUpdate;
  try {
    update = (await request.json()) as TgUpdate;
  } catch {
    return Response.json({ ok: true });
  }
  try {
    if (update.callback_query) {
      await handleCallback(update.callback_query);
    } else if (update.message) {
      await handleMessage(update.message);
    }
  } catch (e) {
    console.error("[telegram] handler error:", e);
  }
  return Response.json({ ok: true });
}
