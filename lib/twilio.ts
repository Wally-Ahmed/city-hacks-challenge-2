// Twilio voice + text (SMS or WhatsApp) from one Twilio account. Server-only.
// Outbound messages use the Twilio REST API (for cross-channel confirmations and
// status notifications). Inbound voice & messages are answered with TwiML in the
// route handlers. No Twilio SDK needed — plain REST + Basic auth.
//
// Channel selection (works TODAY without SMS A2P approval):
//   - Set TWILIO_WHATSAPP_FROM (e.g. +14155238886, the Twilio WhatsApp Sandbox)
//     → text + confirmations go over WhatsApp, instantly, no approval.
//   - Otherwise messages go over SMS (TWILIO_PHONE_NUMBER) once A2P is approved.

const SID = process.env.TWILIO_ACCOUNT_SID;
const TOKEN = process.env.TWILIO_AUTH_TOKEN;
const SMS_FROM = process.env.TWILIO_PHONE_NUMBER; // e.g. +12025550123
const WA_FROM = process.env.TWILIO_WHATSAPP_FROM; // e.g. +14155238886 (sandbox)

const FROM = WA_FROM ?? SMS_FROM;
const useWhatsApp = Boolean(WA_FROM);

/** Prefix an address for WhatsApp when in WhatsApp mode (Twilio convention). */
function channelAddr(n: string): string {
  if (!useWhatsApp) return n;
  return n.startsWith("whatsapp:") ? n : `whatsapp:${n}`;
}

export interface SmsResult {
  ok: boolean;
  sid?: string;
  error?: string;
}

/** True when Twilio outbound is configured (else sendSms logs a stub line). */
export function twilioConfigured(): boolean {
  return Boolean(SID && TOKEN && FROM);
}

/** Send a text (SMS or WhatsApp) via Twilio REST. Logs a stub when unconfigured. */
export async function sendSms(to: string, body: string): Promise<SmsResult> {
  if (!SID || !TOKEN || !FROM) {
    console.log(`[${useWhatsApp ? "whatsapp" : "sms"}:stub] → ${to}: ${body}`);
    return { ok: true, sid: `stub-${Date.now()}` };
  }
  const url = `https://api.twilio.com/2010-04-01/Accounts/${SID}/Messages.json`;
  const form = new URLSearchParams({
    To: channelAddr(to),
    From: channelAddr(FROM),
    Body: body,
  });
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        Authorization:
          "Basic " + Buffer.from(`${SID}:${TOKEN}`).toString("base64"),
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: form,
    });
    const json = (await res.json().catch(() => ({}))) as {
      sid?: string;
      message?: string;
    };
    if (!res.ok) {
      return { ok: false, error: json.message ?? `Twilio HTTP ${res.status}` };
    }
    return { ok: true, sid: json.sid };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

/** Escape a string for safe inclusion in TwiML XML. */
export function xmlEscape(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function twiml(inner: string): Response {
  return new Response(
    `<?xml version="1.0" encoding="UTF-8"?><Response>${inner}</Response>`,
    { headers: { "Content-Type": "text/xml" } },
  );
}

/** Inbound text reply (SMS or WhatsApp): one or more <Message> bodies. */
export function twimlMessage(...messages: string[]): Response {
  return twiml(messages.map((m) => `<Message>${xmlEscape(m)}</Message>`).join(""));
}

/** Voice: say `text`, then gather more speech (posts back to `action`). */
export function twimlSayAndGather(text: string, action: string): Response {
  const a = xmlEscape(action);
  return twiml(
    `<Gather input="speech" action="${a}" method="POST" speechTimeout="auto" language="en-US">` +
      `<Say voice="Polly.Joanna">${xmlEscape(text)}</Say>` +
      `</Gather>` +
      // No speech captured → loop back so the caller isn't dropped.
      `<Redirect method="POST">${a}</Redirect>`,
  );
}

/** Voice: say `text` and hang up. */
export function twimlSayHangup(text: string): Response {
  return twiml(`<Say voice="Polly.Joanna">${xmlEscape(text)}</Say><Hangup/>`);
}
