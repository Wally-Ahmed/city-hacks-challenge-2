// Telegram Bot API helpers (text messages + inline keyboard buttons).
// Server-only. Plain REST against https://api.telegram.org/bot<token>/<method> —
// no SDK. A logging stub runs when TELEGRAM_BOT_TOKEN is unset.

const TOKEN = process.env.TELEGRAM_BOT_TOKEN;

/** True when a bot token is configured (else calls log a stub line). */
export function telegramConfigured(): boolean {
  return Boolean(TOKEN);
}

export interface InlineButton {
  text: string;
  callback_data: string;
}

/** Build a reply_markup from rows of inline buttons. */
export function inlineKeyboard(rows: InlineButton[][]) {
  return { inline_keyboard: rows };
}

export interface TgResult {
  ok: boolean;
  error?: string;
}

async function call(
  method: string,
  body: Record<string, unknown>,
): Promise<TgResult> {
  if (!TOKEN) {
    console.log(`[telegram:stub] ${method}: ${JSON.stringify(body)}`);
    return { ok: true };
  }
  try {
    const res = await fetch(`https://api.telegram.org/bot${TOKEN}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const json = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      description?: string;
    };
    if (!res.ok || !json.ok) {
      return {
        ok: false,
        error: json.description ?? `Telegram HTTP ${res.status}`,
      };
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

/** Send a text message, optionally with an inline keyboard. */
export async function sendMessage(
  chatId: number | string,
  text: string,
  replyMarkup?: ReturnType<typeof inlineKeyboard>,
): Promise<TgResult> {
  const body: Record<string, unknown> = { chat_id: chatId, text };
  if (replyMarkup) body.reply_markup = replyMarkup;
  return call("sendMessage", body);
}

/** Acknowledge a button tap so the client stops its loading spinner. */
export async function answerCallbackQuery(
  id: string,
  text?: string,
): Promise<TgResult> {
  const body: Record<string, unknown> = { callback_query_id: id };
  if (text) body.text = text;
  return call("answerCallbackQuery", body);
}

/** Show a transient "typing…" indicator while the agent works. */
export async function sendTyping(chatId: number | string): Promise<void> {
  await call("sendChatAction", { chat_id: chatId, action: "typing" });
}
