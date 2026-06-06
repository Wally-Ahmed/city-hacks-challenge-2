# Deploying Challenge 2 (AI intake) to Fly.io

Self-hosted via `next start` in a Docker image (`Dockerfile` + `fly.toml`). Secrets live on
Fly — never committed. Run everything from this folder (`challange_2/`).

## Prerequisites
1. **Fly.io account + flyctl:** `brew install flyctl` → `fly auth login`
2. **Hosted MongoDB** (required — the confirm flow stores the in-flight draft + conversations +
   student↔order links there; localhost Mongo won't exist on Fly). Easiest = free **MongoDB
   Atlas M0**: create a cluster, add a DB user, allow network access from `0.0.0.0/0`, and copy
   the connection string (`mongodb+srv://USER:PASS@cluster0.xxxx.mongodb.net/?retryWrites=true&w=majority`).

## 1 — Create the app
```bash
fly launch --no-deploy --copy-config --name <your-unique-name> --region ewr
# (or set `app =` in fly.toml, then: fly apps create <your-unique-name>)
```

## 2 — Set secrets (copy the secret values from your local .env.local; MONGODB_URI is new)
```bash
fly secrets set \
  CA_DATA_MODE=auto \
  CA_CLIENT_ID="..." \
  CA_CLIENT_SECRET="..." \
  CA_SUBDOMAIN="..." \
  DEFAULT_ASSIGNEE_ID="..." \
  OPENAI_API_KEY="sk-..." \
  OPENAI_MODEL="gpt-5-mini" \
  OPENAI_VOICE_MODEL="gpt-4o" \
  MONGODB_URI="mongodb+srv://...your-atlas-uri..." \
  MONGODB_DB="cityhacks" \
  TWILIO_ACCOUNT_SID="AC..." \
  TWILIO_AUTH_TOKEN="..." \
  TWILIO_PHONE_NUMBER="+18554497881" \
  TELEGRAM_BOT_TOKEN="...:..."
```

## 3 — Deploy
```bash
fly deploy
```
App URL: `https://<your-unique-name>.fly.dev`. Sanity check: open `/` (dashboard) and
`/architecture.html` (diagram).

## 4 — Point the webhooks at Fly (replaces the cloudflared tunnel)
```bash
APP="https://<your-unique-name>.fly.dev"

# Telegram
curl "https://api.telegram.org/bot$TELEGRAM_BOT_TOKEN/setWebhook" \
  --data-urlencode "url=$APP/api/telegram/webhook" \
  --data-urlencode 'allowed_updates=["message","callback_query"]'

# Twilio voice + SMS (number SID below is +18554497881)
curl -X POST "https://api.twilio.com/2010-04-01/Accounts/$TWILIO_ACCOUNT_SID/IncomingPhoneNumbers/PNa07c86b2975743bab7927e37a0bd7a9f.json" \
  -u "$TWILIO_ACCOUNT_SID:$TWILIO_AUTH_TOKEN" \
  --data-urlencode "VoiceUrl=$APP/api/twilio/voice" \
  --data-urlencode "SmsUrl=$APP/api/twilio/sms"
```

## 5 — Test
- **Telegram:** message your bot → intake → tap **Yes** → work order in CriticalAsset.
- **Voice:** call **+1 855 449 7881** → describe the issue → say **"yes"**. (Trial: only verified caller IDs can call until you upgrade.)
- **Dashboard:** `$APP/` ; **Diagram:** `$APP/architecture.html`.

## Handy
- Logs: `fly logs` · Restart: `fly apps restart <name>` · Status: `fly status`
- Once webhooks point at Fly, you can stop the local dev server + cloudflared tunnel.
