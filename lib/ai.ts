// The student-intake AI agent: OpenAI with a tool-use loop. Server-only.
// Tools: match_location (resolve "where" → a real locationId), list_student_orders
// (multi-order disambiguation), add_change_request (append to an existing order),
// propose_report (finalize a polished report).

import OpenAI from "openai";
import { getLocations } from "@/lib/criticalasset";
import { addChangeRequest, getStudentByPhone } from "@/lib/mongo";

const MODEL = process.env.OPENAI_MODEL ?? process.env.AI_MODEL ?? "gpt-4o";
// Voice turns must answer within Twilio's ~15s webhook timeout. Reasoning models
// (e.g. gpt-5-mini) can blow past it on tool-calling turns → Twilio "an
// application error has occurred". The voice channel uses a fast, non-reasoning
// model; override with OPENAI_VOICE_MODEL.
const VOICE_MODEL = process.env.OPENAI_VOICE_MODEL ?? "gpt-4o";

export const SERVICE_CATEGORIES = [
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
export const PRIORITIES = ["low", "medium", "high", "critical"];
export const WORK_ORDER_TYPES = [
  "corrective_maintenance",
  "emergency",
  "preventive_maintenance",
  "installation",
];

export interface ReportProposal {
  title: string;
  report: string;
  serviceCategory: string;
  priority: string;
  locationId: string;
  locationName: string;
  workOrderType: string;
}
export interface AgentContext {
  phone?: string | null;
  channel: "web" | "whatsapp" | "sms" | "voice" | "telegram";
}
export interface AgentResult {
  reply: string;
  proposal: ReportProposal | null;
}

/** Provider-agnostic chat message shape (OpenAI format) the routes build. */
export type AgentMessage = OpenAI.Chat.Completions.ChatCompletionMessageParam;

function systemPrompt(ctx: AgentContext): string {
  return `You are the intake assistant for CriticalAsset facilities at a NYC school building portfolio. A student is reporting a maintenance problem. Be warm, brief, and efficient.

Do this, in as few turns as possible:
1. Understand the ISSUE — what's wrong, how bad, any safety concern.
2. Resolve WHERE it is — the ADDRESS/BUILDING is required. If the student hasn't given a building/address, ASK for it. Then call match_location to confirm it maps to a REAL CriticalAsset location (an actual building/address in the portfolio). If it's ambiguous or nothing matches, ask one short clarifying question and re-check. NEVER invent or guess a location — only continue once the address is confirmed against a real location.
3. Acknowledge any PHOTOS the student attached (you can see attached images — describe what you see if helpful).
4. When you have the issue + a resolved location + classification, write a POLISHED, professional work-order report and call propose_report with every field.

Classification:
- service_category ∈ {${SERVICE_CATEGORIES.join(", ")}}
- priority ∈ {${PRIORITIES.join(", ")}}
- work_order_type ∈ {${WORK_ORDER_TYPES.join(", ")}} — use "emergency" only for safety/urgent issues.

After calling propose_report, tell the student the report is ready to review, edit, and submit, and that you'll text them status updates.
Keep the report concise but specific: what, where, impact, and any safety note. Don't re-ask for things you already know.

Returning students / changes to an existing order: if the student wants to add context or a photo to a request they already made, call list_student_orders. If they have several, ask WHICH one first. Then call add_change_request to append their note. You may NEVER delete or overwrite anything on an existing order — only ADD notes/photos.${
    ctx.phone
      ? "\n- This student's phone is on file, so list_student_orders / add_change_request are available."
      : "\n- No phone on file yet; ask for it before looking up or amending existing orders."
  }`;
}

const tools: OpenAI.Chat.Completions.ChatCompletionTool[] = [
  {
    type: "function",
    function: {
      name: "match_location",
      description:
        "Resolve a free-text place (building/room) to known CriticalAsset locations. Returns candidate locations with ids. Call before proposing a report.",
      parameters: {
        type: "object",
        properties: {
          query: {
            type: "string",
            description: "The place described, e.g. 'room 304' or 'the gym'.",
          },
        },
        required: ["query"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "list_student_orders",
      description:
        "List work orders already linked to this student (phone on file). Use to disambiguate when they reference an existing request.",
      parameters: { type: "object", properties: {} },
    },
  },
  {
    type: "function",
    function: {
      name: "add_change_request",
      description:
        "Append a note (APPEND-ONLY) to an existing work order the student already created. Use after disambiguating with list_student_orders. Never deletes or overwrites anything.",
      parameters: {
        type: "object",
        properties: {
          work_order_id: { type: "string" },
          note: {
            type: "string",
            description: "What the student wants to add or change.",
          },
        },
        required: ["work_order_id", "note"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "propose_report",
      description:
        "Finalize a polished work-order report for the student to review and submit. Call once you have the issue, a resolved location_id, and classification.",
      parameters: {
        type: "object",
        properties: {
          title: { type: "string" },
          report: { type: "string" },
          service_category: { type: "string", enum: SERVICE_CATEGORIES },
          priority: { type: "string", enum: PRIORITIES },
          work_order_type: { type: "string", enum: WORK_ORDER_TYPES },
          location_id: { type: "string" },
          location_name: { type: "string" },
        },
        required: [
          "title",
          "report",
          "service_category",
          "priority",
          "work_order_type",
          "location_id",
          "location_name",
        ],
      },
    },
  },
];

async function runTool(
  name: string,
  input: Record<string, unknown>,
  ctx: AgentContext,
): Promise<{ result: string; proposal?: ReportProposal }> {
  if (name === "match_location") {
    const q = String(input.query ?? "").toLowerCase();
    const locs = await getLocations();
    const scored = locs
      .map((l) => ({
        l,
        hit: `${l.locationName} ${l.address ?? ""}`.toLowerCase().includes(q),
      }))
      .sort((a, b) => Number(b.hit) - Number(a.hit));
    const top = (scored.some((s) => s.hit) ? scored.filter((s) => s.hit) : scored)
      .slice(0, 8)
      .map((s) => s.l);
    return { result: JSON.stringify({ candidates: top }) };
  }
  if (name === "list_student_orders") {
    if (!ctx.phone) return { result: JSON.stringify({ orders: [] }) };
    try {
      const s = await getStudentByPhone(ctx.phone);
      return { result: JSON.stringify({ orders: s?.workOrderIds ?? [] }) };
    } catch {
      return { result: JSON.stringify({ orders: [], note: "lookup unavailable" }) };
    }
  }
  if (name === "add_change_request") {
    if (!ctx.phone) {
      return { result: JSON.stringify({ error: "No phone on file." }) };
    }
    try {
      await addChangeRequest({
        workOrderId: String(input.work_order_id ?? ""),
        phone: ctx.phone,
        note: String(input.note ?? ""),
        fileIds: [],
      });
      return {
        result: JSON.stringify({
          ok: true,
          message: "Note appended to the order (append-only).",
        }),
      };
    } catch {
      return { result: JSON.stringify({ error: "Could not save the note now." }) };
    }
  }
  if (name === "propose_report") {
    const proposal: ReportProposal = {
      title: String(input.title ?? ""),
      report: String(input.report ?? ""),
      serviceCategory: String(input.service_category ?? "general"),
      priority: String(input.priority ?? "medium"),
      locationId: String(input.location_id ?? ""),
      locationName: String(input.location_name ?? ""),
      workOrderType: String(input.work_order_type ?? "corrective_maintenance"),
    };
    return {
      result: JSON.stringify({
        ok: true,
        message: "Report proposed. The student can review, edit, and submit it.",
      }),
      proposal,
    };
  }
  return { result: JSON.stringify({ error: `unknown tool ${name}` }) };
}

/** Run one agent turn (with an internal tool loop) over the message history. */
export async function runAgent(
  messages: AgentMessage[],
  ctx: AgentContext,
): Promise<AgentResult> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    throw new Error("OPENAI_API_KEY is not set — add it to .env.local.");
  }
  const client = new OpenAI({ apiKey });
  // Fast model on voice (Twilio's ~15s timeout); quality model on other channels.
  const model = ctx.channel === "voice" ? VOICE_MODEL : MODEL;

  const convo: AgentMessage[] = [
    { role: "system", content: systemPrompt(ctx) },
    ...messages,
  ];
  let proposal: ReportProposal | null = null;

  for (let step = 0; step < 6; step++) {
    const res = await client.chat.completions.create({
      model,
      max_completion_tokens: 1500,
      messages: convo,
      tools,
      tool_choice: "auto",
    });

    const msg = res.choices[0]?.message;
    if (!msg) {
      return { reply: "Sorry — I didn't catch that. Could you try again?", proposal };
    }
    const toolCalls = msg.tool_calls ?? [];

    // Record the assistant turn (with any tool calls) before answering them.
    convo.push(
      toolCalls.length
        ? { role: "assistant", content: msg.content ?? "", tool_calls: toolCalls }
        : { role: "assistant", content: msg.content ?? "" },
    );

    if (!toolCalls.length) {
      return { reply: (msg.content ?? "").trim(), proposal };
    }

    for (const tc of toolCalls) {
      if (tc.type !== "function") continue;
      let args: Record<string, unknown> = {};
      try {
        args = JSON.parse(tc.function.arguments || "{}") as Record<string, unknown>;
      } catch {
        args = {};
      }
      const { result, proposal: p } = await runTool(tc.function.name, args, ctx);
      if (p) proposal = p;
      convo.push({ role: "tool", tool_call_id: tc.id, content: result });
    }
  }

  return {
    reply: "Let's keep going — could you add a little more detail?",
    proposal,
  };
}
