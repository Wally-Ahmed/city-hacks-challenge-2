#!/usr/bin/env bash
# Verify a phone number as a Twilio Caller ID.
#
# Twilio TRIAL accounts only accept inbound calls FROM verified numbers, so every
# phone that will call the agent must be verified once. (Upgrading the account
# removes this requirement entirely.)
#
# Usage:
#   bash scripts/verify-twilio-number.sh +1XXXXXXXXXX
#
# Twilio immediately CALLS that number — answer it and key in the 6-digit code
# this script prints. Reads TWILIO_ACCOUNT_SID / TWILIO_AUTH_TOKEN from .env.local.

NUM="$1"
if [ -z "$NUM" ]; then
  echo "Usage: bash scripts/verify-twilio-number.sh +1XXXXXXXXXX"
  exit 1
fi

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
ENV="$ROOT/.env.local"
SID=$(grep -E '^TWILIO_ACCOUNT_SID=' "$ENV" 2>/dev/null | head -1 | cut -d= -f2-)
TOK=$(grep -E '^TWILIO_AUTH_TOKEN=' "$ENV" 2>/dev/null | head -1 | cut -d= -f2-)
if [ -z "$SID" ] || [ -z "$TOK" ]; then
  echo "ERROR: TWILIO_ACCOUNT_SID / TWILIO_AUTH_TOKEN not found in $ENV"
  exit 1
fi

API="https://api.twilio.com/2010-04-01/Accounts/$SID"
ENC=$(python3 -c "import urllib.parse,sys; print(urllib.parse.quote(sys.argv[1]))" "$NUM")

# Skip if already verified.
ALREADY=$(curl -s -u "$SID:$TOK" "$API/OutgoingCallerIds.json?PhoneNumber=$ENC" \
  | python3 -c "import sys,json; print(len(json.load(sys.stdin).get('outgoing_caller_ids',[])))" 2>/dev/null)
if [ "${ALREADY:-0}" -ge 1 ]; then
  echo "✅ $NUM is already a Verified Caller ID — nothing to do."
  exit 0
fi

# Start verification → Twilio calls the number; the caller enters the code below.
curl -s -u "$SID:$TOK" -X POST "$API/OutgoingCallerIds.json" --data-urlencode "PhoneNumber=$NUM" \
  | python3 -c "
import sys,json
d=json.load(sys.stdin)
code=d.get('validation_code')
if code:
    print('📞 Twilio is calling $NUM now — answer and enter this code: '+str(code))
else:
    print('ERROR:', d.get('message') or json.dumps(d))
"
