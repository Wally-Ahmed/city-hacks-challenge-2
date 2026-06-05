// Outbound WhatsApp messaging behind a provider interface, so the flow works
// with or without credentials: a Twilio adapter when TWILIO_* is set, else a
// logging stub. Server-only.

export interface SendResult {
  ok: boolean;
  id?: string;
  error?: string;
  provider: string;
}

export interface MessagingProvider {
  readonly name: string;
  send(to: string, body: string): Promise<SendResult>;
}

class StubProvider implements MessagingProvider {
  readonly name = "stub";
  async send(to: string, body: string): Promise<SendResult> {
    // Visible in the server log; no network. Real provider drops in later.
    console.log(`[whatsapp:stub] → ${to}: ${body}`);
    return { ok: true, id: `stub-${Date.now()}`, provider: this.name };
  }
}

class TwilioProvider implements MessagingProvider {
  readonly name = "twilio";
  constructor(
    private sid: string,
    private token: string,
    private from: string,
  ) {}

  async send(to: string, body: string): Promise<SendResult> {
    const wa = (n: string) => (n.startsWith("whatsapp:") ? n : `whatsapp:${n}`);
    const url = `https://api.twilio.com/2010-04-01/Accounts/${this.sid}/Messages.json`;
    const form = new URLSearchParams({
      To: wa(to),
      From: wa(this.from),
      Body: body,
    });
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: {
          Authorization:
            "Basic " +
            Buffer.from(`${this.sid}:${this.token}`).toString("base64"),
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: form,
      });
      const json = (await res.json().catch(() => ({}))) as {
        sid?: string;
        message?: string;
      };
      if (!res.ok) {
        return {
          ok: false,
          error: json.message ?? `Twilio HTTP ${res.status}`,
          provider: this.name,
        };
      }
      return { ok: true, id: json.sid, provider: this.name };
    } catch (e) {
      return { ok: false, error: (e as Error).message, provider: this.name };
    }
  }
}

let cached: MessagingProvider | null = null;

export function getMessagingProvider(): MessagingProvider {
  if (cached) return cached;
  const sid = process.env.TWILIO_ACCOUNT_SID;
  const token = process.env.TWILIO_AUTH_TOKEN;
  const from = process.env.TWILIO_WHATSAPP_FROM;
  cached = sid && token && from ? new TwilioProvider(sid, token, from) : new StubProvider();
  return cached;
}

export async function sendWhatsApp(to: string, body: string): Promise<SendResult> {
  return getMessagingProvider().send(to, body);
}
