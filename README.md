# Challenge 01 — Work Orders Dashboard

A building-operations console for a NYC school portfolio. It authenticates to the
**CriticalAsset** API with **OAuth2 Client Credentials** (server-side), pulls work
orders with a single **GraphQL** query, and renders a counter row, a filterable
work-order table, and a detail panel.

> Built for **The City Hacks The State**, NYC Tech Week 2026 · Powered by CriticalAsset.

![Work Orders Dashboard](docs/dashboard.png)

## Highlights

- **Client-credentials auth**, done **server-side** — the Client Secret never
  reaches the browser. The token is cached in server memory until ~1 min before
  expiry and refreshed once automatically on an auth error.
- **GraphQL** against your workspace endpoint (`<subdomain>.criticalasset.com/api`):
  one `applicationClientCredentialsToken` mutation for the token, one
  `workOrders` query for the data.
- **Counter row** — Open / In Progress / Overdue (+ total). Each card is a
  one-click filter, so a number turns straight into a focused list.
- **Filterable table** — full-text search (title, asset, building, assignee) plus
  status and priority dropdowns. Shows title, status, priority, asset, location,
  and due date with an overdue marker.
- **Detail panel** — full record for the selected order, with a "Open in Maps"
  link for the building.
- **Bonus** — work orders joined to assets *and* locations; a **Top 5 buildings
  by open work** ranking that doubles as a building filter.
- **Resilient demo** — with no credentials (or if a live call fails) it falls back
  to a realistic sample portfolio and says so honestly via a `source` + `notice`
  banner. It never silently fakes "live".

## Quick start

```bash
npm install        # already done if you scaffolded here
npm run dev        # http://localhost:3000
```

Out of the box it runs on **sample data** (no credentials required) so you can
demo immediately.

### Local-only / offline

To keep everything local and skip the network entirely, set `CA_DATA_MODE=mock`
in `.env.local`. The dashboard runs on the sample portfolio, the header shows
the honest **Sample data** badge, and no live call is attempted (any credentials
in the file are ignored until you switch back to `auto`/`live`).

## Going live (real CriticalAsset data)

1. Log into your CriticalAsset workspace → **Developer Console** → **Create
   Application**. Grant type: **Server-to-Server / Client Credentials**. Scopes:
   `workorders:read` (plus `assets:read`, `locations:read` for the bonus joins).
2. Copy the **Client ID** and the **Client Secret** (the secret is shown once).
3. Put them in `.env.local` (already git-ignored):

   ```bash
   cp .env.example .env.local   # then edit
   ```
   ```env
   CA_CLIENT_ID=your_client_id
   CA_CLIENT_SECRET=your_client_secret
   # Your workspace subdomain — applications are bound to it, so the API lives
   # at https://<subdomain>.criticalasset.com (NOT bare api.criticalasset.com).
   # It's the first label of your CriticalAsset login URL:
   # https://acme.criticalasset.com -> CA_SUBDOMAIN=acme
   CA_SUBDOMAIN=your_workspace
   ```
4. Restart `npm run dev`. The header badge flips from amber **Sample data** to
   green **Live**.

No code changes are needed to switch — credentials + subdomain are the only
toggle. (You can instead set `CA_TOKEN_URL` / `CA_API_URL` to full URLs.)

## How it works

```
                  ┌─ Telegram bot   text + buttons (✅ Yes / ✖️ Cancel / 💬 Keep talking)
  STUDENTS ──────┼─ Phone call      Twilio voice; spoken "yes" files, "cancel" → are-you-sure
                  └─ Web chat        intake UI + photos
                             │  POST /api/{telegram/webhook, twilio/{voice,sms}, intake/*}
                             ▼
             lib/ai.ts — OpenAI agent (gpt-5-mini), tool-use loop
               tools: match_location · propose_report · add_change_request (append-only)
               ── any WRITE commits only after explicit confirmation (buttons or spoken "yes") ──
                             │
               ┌─────────────┴──────────────┐
               ▼                             ▼
      lib/criticalasset.ts          lib/mongo.ts  (db: cityhacks)
      GraphQL + OAuth2  ──►          conversations · student ↔ work-order links
      CriticalAsset (LIVE           · change requests · notifications
      work orders)
               ▲
               │  GET /api/workorders   (server-only; the secret never reaches the browser;
               │                         falls back to lib/mockData.ts on no creds / error)
      OPERATOR ─ Work Orders Dashboard (this app) reads + filters the live orders
```

> **Note on auth:** the challenge flyer shows a REST `POST /oauth/token`
> (form-encoded) flow, but the real deployment is GraphQL end-to-end — the
> client-credentials grant is the `applicationClientCredentialsToken` mutation,
> and there is no REST token endpoint. The client targets the real API.

The live GraphQL (in `lib/criticalasset.ts`), mapped onto the dashboard model:

```graphql
mutation { applicationClientCredentialsToken(input: { clientId, clientSecret }) { accessToken expiresIn } }

query FetchWorkOrders($limit: Int) {
  workOrders(limit: $limit) {
    totalCount
    nodes {
      id title executionPriority severity startDate endDate createdAt
      workOrderServiceCategory
      workOrderStage { id name }                       # → status
      location { id locationName address coordinates }
      workOrderAssets { asset { id name } }            # → asset
      workOrderAssignments { users { id firstName lastName email } }  # → assignee
    }
  }
}
```

### Project layout

| Path | Role |
| --- | --- |
| `app/page.tsx` | Dashboard (client): fetch, filter/selection state, layout |
| `app/api/workorders/route.ts` | Server route: live-or-mock data source |
| `lib/criticalasset.ts` | OAuth token cache + GraphQL fetch (server-only) |
| `lib/mockData.ts` | Deterministic NYC sample portfolio |
| `lib/derive.ts` | Pure helpers: normalize status/priority, counters, overdue, rollups |
| `lib/types.ts` | Domain + API types |
| `components/*` | CounterRow, Filters, WorkOrderTable, DetailPanel, TopBuildings, badges |

### Environment variables

| Var | Required | Default |
| --- | --- | --- |
| `CA_DATA_MODE` | no | `auto` (`auto` \| `mock` \| `live`) |
| `CA_CLIENT_ID` | for live | — |
| `CA_CLIENT_SECRET` | for live | — |
| `CA_SUBDOMAIN` | for live | — (e.g. `330e21.stg` → `https://330e21.stg.criticalasset.com`) |
| `CA_API_URL` | no | `https://<subdomain>.criticalasset.com/api` (GraphQL; used for auth + data) |
| `CA_SCOPES` | no | — (token carries the app's granted scopes) |

## Security notes

- Secrets are read only in server code (no `NEXT_PUBLIC_` prefix) and never sent
  to the browser. The browser only ever calls our own `/api/workorders`.
- `.env*` is git-ignored (`.env.example` is the only tracked template).
- Handles `401` (refresh once), `403` (clear "missing scope" message), and `429`
  (surfaces `Retry-After`).

## Scripts

```bash
npm run dev     # dev server (Turbopack)
npm run build   # production build + typecheck
npm start       # serve the production build
npm run lint    # eslint
```

Built with Next.js 16 (App Router), React 19, TypeScript, and Tailwind CSS v4.
