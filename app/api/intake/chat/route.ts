// POST /api/intake/chat — one agent turn for the student intake chatbot.
// Body: { messages: {role,content}[], images?: {mediaType,data}[], phone?, channel? }
// Returns: { reply, proposal? }

import { NextResponse } from "next/server";
import type OpenAI from "openai";
import { runAgent, type AgentContext, type AgentMessage } from "@/lib/ai";
import { normalizePhone } from "@/lib/mongo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface UiMessage {
  role: "user" | "assistant";
  content: string;
}
interface InImage {
  mediaType: string;
  data: string; // base64 (no data: prefix)
}

export async function POST(request: Request) {
  let body: {
    messages?: UiMessage[];
    images?: InImage[];
    phone?: string;
    channel?: "web" | "whatsapp";
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });
  }

  const messages = Array.isArray(body.messages) ? body.messages : [];
  if (messages.length === 0) {
    return NextResponse.json({ error: "No messages." }, { status: 400 });
  }

  const msgs: AgentMessage[] = messages.map((m): AgentMessage =>
    m.role === "assistant"
      ? { role: "assistant", content: m.content }
      : { role: "user", content: m.content },
  );

  // Attach images (vision) to the final user turn as OpenAI image_url parts.
  const last = msgs[msgs.length - 1];
  if (last && last.role === "user" && body.images?.length) {
    const text = typeof last.content === "string" ? last.content : "";
    last.content = [
      ...body.images.slice(0, 4).map(
        (img): OpenAI.Chat.Completions.ChatCompletionContentPart => ({
          type: "image_url",
          image_url: {
            url: `data:${img.mediaType || "image/jpeg"};base64,${img.data}`,
          },
        }),
      ),
      { type: "text", text: text || "(see the attached photo)" },
    ];
  }

  const ctx: AgentContext = {
    phone: body.phone ? normalizePhone(body.phone) : null,
    channel: body.channel ?? "web",
  };

  try {
    const result = await runAgent(msgs, ctx);
    return NextResponse.json(result);
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 502 });
  }
}
