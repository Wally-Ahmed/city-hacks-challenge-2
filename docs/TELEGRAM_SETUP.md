# Telegram intake — finishing steps

The Telegram channel is **fully built and green**. Only the bot token + webhook remain.

## Already done
- `lib/telegram.ts` — Bot API helpers (sendMessage, inline keyboard, answerCallbackQuery, typing).
- `app/api/telegram/webhook/route.ts` — inbound updates → OpenAI agent → propose →
  inline buttons (✅ Yes / ✖️ Cancel / 💬 Keep talking); Cancel → "are you sure?";
  Yes → creates a **live CriticalAsset work order**. Typed YES/CANCEL also work.
- `"telegram"` added to `ConversationDoc.channel` and `AgentContext.channel`.
  Per-chat conversation stored in Mongo (Telegram chat id is the identity key).
- Route smoke-tested: a simulated update returns `{"ok":true}` and runs the agent.

## To finish (when you have a Telegram account)

1. **Create the bot.** On a phone with a **real mobile number** (NOT the Twilio number —
   it's recycled/already-registered on Telegram, so signup fails on it), open Telegram,
   sign up, then message **@BotFather** → `/newbot` → pick a name + username ending in `bot`.
   Copy the HTTP API token.

2. **Add the token** to `challange_2/.env.local` (Next dev auto-reloads env):
   ```
   TELEGRAM_BOT_TOKEN=8123456789:AAH...
   ```

3. **Make sure the tunnel is up** and note its URL (the quick-tunnel URL changes each run):
   ```
   cloudflared tunnel --url http://localhost:3001
   # copy the https://<random>.trycloudflare.com it prints
   ```

4. **Point Telegram at the webhook** (reads the token from .env.local):
   ```
   TOKEN=$(grep -E '^TELEGRAM_BOT_TOKEN=' .env.local | cut -d= -f2-)
   TUNNEL=https://<your-tunnel>.trycloudflare.com
   curl -s "https://api.telegram.org/bot$TOKEN/setWebhook" \
     -d "url=$TUNNEL/api/telegram/webhook" \
     -d 'allowed_updates=["message","callback_query"]'
   # expect: {"ok":true,"result":true,...}
   ```

5. **Test.** Open `t.me/<your-bot-username>`, send e.g. *"the AC in room 304 is broken"*,
   answer its questions, then tap **✅ Yes** → a work order appears in CriticalAsset.

## Handy checks
```
# Confirm the webhook is registered (and see any delivery errors):
curl -s "https://api.telegram.org/bot$TOKEN/getWebhookInfo"
```
