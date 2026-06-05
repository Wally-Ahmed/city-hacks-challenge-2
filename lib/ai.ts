// The student-intake AI agent: Claude with a tool-use loop. Server-only.
// Tools: match_location (resolve "where" → a real locationId), list_student_orders
// (multi-order disambiguation), propose_report (finalize a polished report).

import Anthropic from "@anthropic-ai/sdk";
import { getLocations } from "@/lib/criticalasset";
import { addChangeRequest, getStudentByPhone } from "@/lib/mongo";

const MODEL = process.env.AI_MODEL ?? "claude-sonnet-4-6";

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
  channel: "web" | "whatsapp";
}
export interface AgentResult {
  reply: string;
  proposal: ReportProposal | null;
}

function systemPrompt(ctx: AgentContext): string {
  return `You are the intake assistant for CriticalAsset facilities at a NYC school building portfolio. A student is reporting a maintenance problem. Be warm, brief, and efficient.

Do this, in as few turns as possible:
1. Understand the ISSUE — what's wrong, how bad, any safety concern.
2. Resolve WHERE it is: call match_location to map the building/room to a real location. If the result is ambiguous, ask one short clarifying question. Never invent a location.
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

const tools: Anthropic.Tool[] = [
  {
    name: "match_location",
    description:
      "Resolve a free-text place (building/room) to known CriticalAsset locations. Returns candidate locations with ids. Call before proposing a report.",
    input_schema: {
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
  {
    name: "list_student_orders",
    description:
      "List work orders already linked to this student (phone on file). Use to disambiguate when they reference an existing request.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "add_change_request",
    description:
      "Append a note (APPEND-ONLY) to an existing work order the student already created. Use after disambiguating with list_student_orders. Never deletes or overwrites anything.",
    input_schema: {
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
  {
    name: "propose_report",
    description:
      "Finalize a polished work-order report for the student to review and submit. Call once you have the issue, a resolved location_id, and classification.",
    input_schema: {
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
    cache_control: { type: "ephemeral" },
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
  messages: Anthropic.MessageParam[],
  ctx: AgentContext,
): Promise<AgentResult> {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    throw new Error("ANTHROPIC_API_KEY is not set — add it to .env.local.");
  }
  const client = new Anthropic({ apiKey });

  const convo: Anthropic.MessageParam[] = [...messages];
  let proposal: ReportProposal | null = null;

  for (let step = 0; step < 6; step++) {
    const res = await client.messages.create({
      model: MODEL,
      max_tokens: 1500,
      system: [
        {
          type: "text",
          text: systemPrompt(ctx),
          cache_control: { type: "ephemeral" },
        },
      ],
      tools,
      messages: convo,
    });

    const toolUses = res.content.filter(
      (b): b is Anthropic.ToolUseBlock => b.type === "tool_use",
    );
    const text = res.content
      .filter((b): b is Anthropic.TextBlock => b.type === "text")
      .map((b) => b.text)
      .join("\n")
      .trim();

    convo.push({ role: "assistant", content: res.content });

    if (res.stop_reason !== "tool_use" || toolUses.length === 0) {
      return { reply: text, proposal };
    }

    const toolResults: Anthropic.ToolResultBlockParam[] = [];
    for (const tu of toolUses) {
      const { result, proposal: p } = await runTool(
        tu.name,
        (tu.input ?? {}) as Record<string, unknown>,
        ctx,
      );
      if (p) proposal = p;
      toolResults.push({
        type: "tool_result",
        tool_use_id: tu.id,
        content: result,
      });
    }
    convo.push({ role: "user", content: toolResults });
  }

  return {
    reply: "Let's keep going — could you add a little more detail?",
    proposal,
  };
}
