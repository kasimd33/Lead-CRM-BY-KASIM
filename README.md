# Leads CRM Syvaxia

High-velocity student inquiry management, counseling workflow & follow-up portal.
Built per the v1.0 PRD: Inbox-Zero Action Queue, mandatory follow-up scheduling,
database-level duplicate prevention, and 100% 20-column CSV reporting parity.

## Stack

- **Frontend**: Next.js 15 (App Router, client SPA) + Tailwind CSS 3.4 + TanStack Table
- **Backend**: InsForge (PostgreSQL + PostgREST, auth, RLS, edge functions)
- **Timezone**: all date math is IST (`Asia/Kolkata`) — DB computed columns, UI, and CSV

## Run locally

```bash
npm install
npm run dev        # http://localhost:3000
# production:
npm run build && npm start
```

`.env.local` already contains the InsForge URL + anon key (created at project setup).

## Accounts (seeded)

| Role | Email | Password |
|---|---|---|
| Super Admin | `admin@syvaxia.com` | `Syvaxia@2026` |
| Counselor | `priya@syvaxia.com` | `Counselor@2026` |
| Counselor | `rahul@syvaxia.com` | `Counselor@2026` |
| Counselor | `anita.desai@syvaxia.com` | `Counselor@2026` |
| Counselor | `vikram.rao@syvaxia.com` | `Counselor@2026` |
| Counselor | `sneha.iyer@syvaxia.com` | `Counselor@2026` |
| Counselor | `arjun.mehta@syvaxia.com` | `Counselor@2026` |
| Counselor | `deepika.nair@syvaxia.com` | `Counselor@2026` |

The five counsellors below the line were added by `scripts/seed-call-logs.mjs`, which
also plants 14 days of realistic call logs (908 rows) for the Call Reports dashboard.
It is idempotent — re-running skips seeding when `call_logs` already has rows.

> **Change these passwords after first login** (password reset flow). New accounts are
> created by admins in **Team Settings**. Email verification is disabled — accounts are
> admin-provisioned.

## Architecture

### Database (Postgres, via InsForge migrations)

- `public.profiles` — RBAC roles (`admin` / `counselor`), active flag
- `public.leads` — stored facts + DB-enforced rules:
  - `unique_phone_course` UNIQUE constraint (column **19: key**) blocks exact duplicates
  - `followup_rules` CHECK — active leads always have a follow-up date; terminal leads never do
  - `enrolled_requires_budget` / `lost_requires_reason` CHECKs — terminal exit validation
  - `lead_code` generated column (`SYV-1001…`), immutable `created_at`
  - trigger `set_enrolled_at` — stamps `enrolled_at` on transition to Enrolled
- `public.lead_remarks` — append-only (no UPDATE/DELETE granted to anyone but service)
- `public.crm_leads_view` — the exact 20-column reporting structure (`Lead ID` → `rank`),
  `security_invoker = true` so RLS applies; computed columns (#14 Days to Follow-up,
  #15 Follow-up Alert, #18 Duplicate Check, #20 rank) all computed in IST
- RPCs: `check_phone` (live duplicate probe), `create_lead` (zero-duplicate gatekeeper +
  cross-course routing + round-robin), `save_call_log` (atomic remark + update + validations),
  `append_remark`, `assign_lead` (admin), `set_user_role` (admin), `ensure_profile`,
  `webhook_create_lead` (service-only)

### Row-Level Security

- Counselors see **only** `assigned_to = auth.uid()` rows — enforced at the database across
  the grid, Kanban, search, remarks, and the raw REST API (verified by `scripts/qa-gates.mjs`)
- Admins see everything; only admins can reassign leads and change roles

### Edge functions (in `insforge/functions/`)

- `leads-webhook` — syvaxia.com ingestion:
  ```bash
  curl -X POST https://j49n2rhf.ap-southeast.insforge.app/functions/leads-webhook \
    -H "Content-Type: application/json" \
    -H "X-Webhook-Secret: <LEADS_WEBHOOK_SECRET>" \
    -d '{"name":"…","phone":"98xxxxxxxx","course":"SAP FICO","source":"Website"}'
  ```
  Secret is stored as an InsForge secret (`npx @insforge/cli secrets get LEADS_WEBHOOK_SECRET`).
  Same dedup/routing pipeline; fresh leads round-robin to the least-loaded counselor.
- `admin-create-user` — verifies the caller is an active admin before creating accounts.

Deploy functions after edits:
```bash
npx -y @insforge/cli functions deploy leads-webhook --file insforge/functions/leads-webhook/index.ts
npx -y @insforge/cli functions deploy admin-create-user --file insforge/functions/admin-create-user/index.ts
```

### Schema changes

Migrations live in `migrations/`. **Create new migrations only via the CLI**
(`npx -y @insforge/cli db migrations new <name>`) — manually created files are rejected —
then fill the file and run `npx -y @insforge/cli db migrations up --all`.

## QA gate

```bash
node scripts/qa-gates.mjs
```

22 automated checks: RBAC isolation (grid/search/remarks/REST), duplicate prevention
(exact + cross-course, UI-RPC level), mandatory follow-up (DB CHECK + RPC), terminal
exit validation (Enrolled needs budget + joining month; Lost needs a reason), role-change
authorization, append-only remarks. All pass against the live backend.

## Keyboard shortcuts

- `Ctrl/Cmd + K` — global lead search palette
- `C` — new lead
- `Esc` — close drawer / modal / palette

## Hosting note

`npx @insforge/cli deployments deploy` currently fails ("Failed to upload deployment file") —
the Vercel integration is not provisioned for this InsForge account (bug filed with InsForge:
id `b101a659-1c5f-4028-9116-ad7f5afc4900`). Until it's fixed, either run locally or deploy to
Vercel manually: `npx vercel` with `NEXT_PUBLIC_INSFORGE_URL` and `NEXT_PUBLIC_INSFORGE_ANON_KEY`
set as project env vars.
