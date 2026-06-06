<!-- Recovered from crashed session transcript f2f0ad42 (plan-mode ExitPlanMode), 2026-06-05. -->

# Challenge 2 — Student AI Intake → Work Order (with WhatsApp follow-up)

## Context
Challenge 1 delivered the **operator** Work Orders Dashboard on the live CriticalAsset
GraphQL API. Challenge 2 adds the **student** side: a student opens an AI chatbot, describes a
problem (issue, where it is, photos), the AI turns the conversation into a **polished report**
the student can edit (directly or by chatting), and on submit it **creates a real CriticalAsset
work order** that appears on the operator dashboard. The student leaves a **phone number**;
afterward they get **WhatsApp** updates as operators change the order, and can send
**append-only change-requests** (add photos/context — never delete). If a student has several
orders, the agent asks **which one** first.

**Hard constraints from the user:**
- Build as a **copy of `challange_1` → `challange_2`**. **`challange_1` is frozen — do not edit it.**
- Store the student's phone number (and anything else the API can't hold) in a **local MongoDB**,
  because the CriticalAsset API has no field for student contact (confirmed: `WorkOrder` has no
  contact/metadata field and there is no work-order comment mutation).

## Key findings (read-only verification against the live staging API)
- **App token scopes** already include `workorders.write/update/delete`, `files.write`,
  `locations.read/write`, `users.read`, `documents.*` → **create / update / upload all allowed**.
- **`locations`** is queryable with the app token (currently one: *330 East 21st Street*,
  id `6d65d0b4-…`) → the AI can map the student's "where" to a required `locationId`.
- **`companyUsers`** is queryable (e.g. `donald.thomas@330e21.com`) → a real user for the required
  assignment. (`me` returns "User not found" — app tokens aren't users — so use `companyUsers`.)
- **`createWorkOrder(input: CreateWorkOrderInput!)`** requires `title`, `locationId`,
  `workOrderType` (enum: preventive_maintenance | corrective_maintenance | installation | emergency),
  `workOrderServiceCategory` (enum: hvac | electrical | plumbing | architectural |
  computers_and_telecom | fire_and_life_safety | landscape | security | structural | general),
  and `workOrderAssignments` (list). Also accepts `description`, `executionPriority`,
  `startDate`/`endDate`, `attachments: [ID!]`, `fileUploads: [FileUploadInput!]`.
- A lighter **`createTicket`** exists (`title!`, `category!`) — not used; we create work orders.

## Decisions (defaults — override any at approval)
- **AI:** Anthropic **Claude** (`claude-opus-4-8`, `claude-sonnet-4-6` for cheap turns) via
  `@anthropic-ai/sdk`, a tool-use agent. Needs `ANTHROPIC_API_KEY`.
- **WhatsApp:** a `MessagingProvider` interface with a **Twilio** adapter (sandbox) **+ a logging
  stub fallback**, so the whole flow runs without credentials and goes live when `TWILIO_*` is set.
- **Entry point:** student intake at **`/report`** in `challange_2`, plus `middleware.ts` mapping
  `report.<host>` → `/report` (works by path locally now, real subdomain once DNS is set).
- **Create model:** **auto-create** the work order on submit (status To Do) → shows on the dashboard
  immediately, matching "update the student as changes are made on our dashboard."
- **Persistence:** local **MongoDB** (`mongodb` driver, `mongodb://localhost:27017/cityhacks`).

## Architecture
```
                       STUDENT-FACING INTAKE CHANNELS                                       OPERATOR
                                                                                    /  (Challenge-1 dashboard)
  ┌──────────────────┐   ┌──────────────────┐   ┌──────────────────┐                  reads work orders
  │ Telegram bot     │   │ Twilio voice call │   │ Web chat         │                  from CriticalAsset
  │ @city_hacks_     │   │ +1 855 449 7881   │   │ (intake UI,      │                        │
  │ the_state_bot    │   │ <Gather> speech;  │   │ "use client")    │                        │ PATCH
  │ text + inline    │   │ spoken confirm:   │   │ chat + report     │                        │ /api/workorders/:id
  │ buttons:         │   │ "yes" submits,    │   │ editor + photos  │                        ▼
  │ ✅ Yes / ✖️ Cancel│   │ "cancel"→sure?    │   │                  │              after update → look up the
  │ / 💬 Keep talking │   │ (Twilio SMS too)  │   │                  │              linked student in Mongo →
  │ Cancel → sure?   │   │                   │   │                  │              Twilio SMS status push
  └────────┬─────────┘   └────────┬──────────┘   └────────┬─────────┘                        ▲
           │ POST                 │ POST                  │ POST /api/intake/{chat,submit,    │
           │ /api/telegram/       │ /api/twilio/          │             upload}               │
           │   webhook            │   {voice,sms}         │                                   │
           └──────────────────────┴───────────┬───────────┴───────────────────────────────────┘
                                               ▼  (Next.js 16 route handlers, server-only)
                              lib/ai.ts — OpenAI agent (gpt-5-mini), tool-use loop
                                               │  tools:
                                               │   match_location · list_student_orders
                                               │   add_change_request (append-only) · propose_report
                          ┌────────────────────┼─────────────────────────────────────────┐
                          ▼                     ▼                                          ▼
           CONFIRMATION GATE          lib/criticalasset.ts                       lib/mongo.ts  (db: cityhacks)
   any WRITE (create OR change)   GraphQL · OAuth2 client-creds:                 conversations (per phone/chat),
   needs explicit confirmation   getLocations, getCompanyUsers,                 students (phone ↔ work-order links),
   — Telegram buttons OR          createWorkOrder (LIVE work order              changeRequests (append-only),
   spoken "yes" — then commit.    on confirm), updateWorkOrder, uploads         notifications
                                               │
                                               ▼
                                   CriticalAsset (live GraphQL API)

  Dev exposure: a cloudflared tunnel publishes localhost so Twilio + Telegram can reach the webhooks.
```
All secrets/tokens stay server-side (same pattern as Challenge 1: browser only calls our routes).

## New / changed files (in `challange_2`)
- `middleware.ts` — rewrite `report.<host>` → `/report`.
- `app/report/page.tsx` (+ `components/intake/*`) — student chat UI, report editor (inline edit +
  "ask the AI to revise"), media drop, phone capture, submit.
- `app/api/intake/chat/route.ts` — the Claude agent turn (streamed). Tools: `matchLocation`,
  `classifyAndDraftReport`, `listStudentOrders`, `finalizeReport`.
- `app/api/intake/submit/route.ts` — `createWorkOrder` (+ attach intake photos via `fileUploads`),
  then upsert the `students` record (phone ↔ workOrderId) in Mongo.
- `app/api/intake/change-request/route.ts` — append-only: add photo (`confirmUpload` belongsTo
  WORK_ORDER) and/or note → `changeRequests`; never deletes.
- `app/api/whatsapp/webhook/route.ts` — inbound (two-way): route a student's WhatsApp message to the
  agent (new request, or a change-request on an existing order; disambiguate if multiple).
- `lib/ai.ts` — Claude client, system prompt, tool definitions + dispatch, report draft/revise.
- `lib/mongo.ts` — cached Mongo client + typed collection helpers.
- `lib/whatsapp.ts` — `MessagingProvider` interface, `TwilioProvider`, `StubProvider` (env-selected).
- `lib/criticalasset.ts` — **add** `createWorkOrder(input)`, `getLocations()`, `getCompanyUsers()`
  (mirror the existing `authedGraphQL` helpers); reuse `uploadAttachment`, `updateWorkOrder`.
- `app/api/workorders/[id]/route.ts` (PATCH) — **add a post-update hook**: if the order is linked to
  a student in Mongo, send a WhatsApp status update + record it in `notifications`.
- Dashboard detail modal (`components/DetailPanel.tsx`) — show the order's **student change-request
  notes** (read from a new `GET /api/workorders/[id]/notes`) so operators see what students asked.

## Data model (MongoDB `cityhacks`)
- `students`: `{ _id, phone, name?, createdAt, workOrderIds: string[] }`
- `conversations`: `{ _id, phone?, channel: 'web'|'whatsapp', messages: [...], reportDraft, status }`
- `changeRequests`: `{ _id, workOrderId, phone, note, fileIds: string[], createdAt }`
- `notifications`: `{ _id, workOrderId, phone, lastStatusSent, history: [{at, text}] }`

## Flows
1. **Intake chat** — agent asks for the issue, location, and photos; classifies
   `workOrderServiceCategory` + `executionPriority`; matches `location` (asks to disambiguate if the
   `locations` list is ambiguous); drafts a polished report.
2. **Review/edit** — student edits the report inline OR says "make it more urgent / add that it's
   leaking" → the agent revises. Photos uploaded now (presign → PUT) and held as file keys.
3. **Submit** → `createWorkOrder` (title, description = report, `locationId`, `workOrderType` =
   corrective_maintenance | emergency, AI `workOrderServiceCategory`, `executionPriority`,
   `workOrderAssignments` = default company user, `fileUploads` = intake photos). Upsert `students`
   with `phone ↔ workOrderId`. Show the student the order id + "we'll WhatsApp you updates."
4. **Multi-order** — when a known phone returns, `listStudentOrders` → agent asks **which order**
   before adding anything.
5. **Change-request (append-only)** — add a photo and/or a note → `changeRequests` + (optionally
   append a dated line to the WO description). **Never deletes/edits existing content.**
6. **Dashboard → student push** — operator PATCHes a WO → hook finds the linked student → WhatsApp
   "Your request '…' is now In Progress." → log in `notifications`.
7. **WhatsApp two-way** — inbound webhook feeds the student's message to the same agent.

## External deps / prerequisites
- **npm:** `@anthropic-ai/sdk`, `mongodb`, `twilio`.
- **Local service:** `mongod` running — `brew services start mongodb-community` (or
  `docker run -p 27017:27017 mongo`).
- **`.env.local`** (in `challange_2`, inherits CA_* from Challenge 1):
  `ANTHROPIC_API_KEY=…`, `MONGODB_URI=mongodb://localhost:27017/cityhacks`,
  `TWILIO_ACCOUNT_SID/TWILIO_AUTH_TOKEN/TWILIO_WHATSAPP_FROM` (optional — stub logs if absent),
  `DEFAULT_ASSIGNEE_ID` (optional — defaults to first `companyUsers`).

## Build sequence
1. **Copy** `challange_1` → `challange_2` (exclude `node_modules`/`.next`/`.git`); `npm install`;
   add the new deps; scaffold `lib/mongo.ts`, `lib/whatsapp.ts`, env + `.env.example`.
2. **CriticalAsset additions** (`createWorkOrder`, `getLocations`, `getCompanyUsers`).
3. **Core loop**: `/report` chat UI + `/api/intake/chat` + `/api/intake/submit` (`lib/ai.ts`) →
   demoable: chat → AI report → edit → create work order (with photos) on the dashboard.
4. **Multi-order** + **change-requests** (+ surface notes on the dashboard modal).
5. **WhatsApp**: outbound from the dashboard PATCH hook + inbound webhook + `notifications`.
6. **Subdomain** middleware.

## Verification (end-to-end)
- Start `mongod`; set `.env.local`; `npm run dev` in `challange_2`.
- Visit `/report` (or `report.localhost:3000`): chat "the heater in room 304 is broken," attach a
  photo, give a phone number → AI report → tweak via chat → **Submit** → confirm a **new work order
  on the dashboard (`/`)** with the photo attached, and a `students` doc in Mongo linking phone ↔
  order id.
- Edit that order on the dashboard → student receives a **WhatsApp** update (or a stub log line) and
  a `notifications` entry.
- From the student side, **add a photo/context** → appears as an **append-only change-request note**
  on the dashboard detail modal; the original report is unchanged.
- Return with the **same phone** for a second issue → the agent asks **which order**.
- `npm run build` + `tsc --noEmit` pass.

## Notes / risks
- `createWorkOrder` `workOrderAssignments` requires a value — assign to a default `companyUsers[0]`
  (introspect `WorkOrderAssignmentType` for the enum at build time); fall back to an empty list if
  the API accepts it.
- "Update as changes are made on our dashboard" is driven by **our** PATCH route hook. Changes made
  directly in CriticalAsset (outside our dashboard) would need polling — out of scope unless wanted.
- WhatsApp inbound needs a public webhook (Twilio sandbox + a tunnel like `ngrok`) to demo two-way;
  outbound + the stub work without a tunnel.
- `challange_1` remains untouched; all work lands in `challange_2`.
