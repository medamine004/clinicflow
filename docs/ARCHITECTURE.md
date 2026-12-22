# Architecture

## Layers

```mermaid
flowchart TB
  subgraph Browser["React app (src/web)"]
    Pages["Public pages · staff app pages"] --> ApiIf["Api interface"]
    ApiIf --> Http["HttpApi (fetch)"]
    ApiIf --> Demo["DemoApi (demo mode)"]
  end
  Http -->|REST + bearer token| Server
  subgraph Server["Node.js API (server/)"]
    Router["app.ts: auth, rate limits, CORS, error mapping"] --> Ops1["operations.ts"]
  end
  Demo --> Ops2["operations.ts"]
  Ops1 --> Svc1["ClinicService"]
  Ops2 --> Svc2["ClinicService"]
  Svc1 --> Sqlite["SqliteDb (node:sqlite, migrations)"]
  Svc2 --> Mem["MemoryClinicStore (localStorage)"]
  Svc1 & Svc2 --> Domain["src/domain: pure rules + zod schemas"]
```

The same code runs on the server and in the demo: `operations.ts` names every operation once (method, path, how to call the service), the server routes HTTP requests through it and the demo calls it directly. `ClinicService` holds the rules that need state (roles, transactions, audit); `src/domain` holds the rules that do not (slots, permissions, invoice numbering, reminder selection, report figures).

## Decisions

**Authorisation in the service, not the UI.** Each `ClinicService` method starts with `authorize(actor, permission)` and, for practitioners, narrows queries to their own patients and appointments. The React app reads the same permission list only to decide what to show. The HTTP tests check the refusals directly (403s, notes absent from responses).

**Clinical notes are a separate table and a separate permission.** `getPatient` attaches notes only when the caller has `notes.read`, which only practitioners have. Opening a record writes an audit entry, with a different action when notes were included.

**Append-only audit log.** Every write runs inside a transaction that also appends an audit entry, so a change and its log entry succeed or fail together. In SQLite, triggers reject `UPDATE` and `DELETE` on the audit table.

**Versioned migrations.** `server/db.ts` keeps an ordered list of migrations keyed by `PRAGMA user_version`. Version 2 adds patients, notes, invoices, reminders, practitioners, services, settings and audit, and rebuilds the staff table to add the practitioner role. A test creates a real v1 database file, migrates it and checks the data survives and a second start changes nothing.

**Invoices.** Numbers are `PREFIX-YEAR-NNNN`, gap-free per year, computed inside the transaction that inserts the invoice. Only completed visits can be invoiced; a partial unique index allows one non-void invoice per appointment. Voiding keeps the number and requires a reason.

**Reminders say what happened.** `generateReminders` selects booked visits inside the lead window for patients who consented, skips ones already prepared, and stores the message text. Without a configured `Notifier` the status is `not_sent_no_provider` and the dispatch endpoint answers 501. Nothing pretends to have been sent.

**Validation with zod, shared.** Schemas in `src/domain/schemas.ts` validate every staff input on the server and in the demo, and their messages name the field so the UI can mark it.

**Concurrency.** Booking re-reads the day's appointments and inserts inside `BEGIN IMMEDIATE`, so simultaneous requests for one slot are serialised. A test fires 8 at once and expects exactly one success.

**Demo mode is explicit and isolated.** Without `VITE_API_URL` at build time the app uses `DemoApi`, shows a banner on every page and stores fictional data under its own key in `localStorage`. Demo passwords are compared in the browser and only exist in demo data; the real server has no default account and creates an admin only from environment variables.

**Charts without a library.** Small SVG components draw from tokens in the stylesheet (validated colour slots for light and dark), with hover and keyboard tooltips and a table view for every chart.

## What would change for production

- HTTPS in front of the API, `CLINICFLOW_ORIGINS` set to the real site, and encrypted backups of the SQLite file (or a move to PostgreSQL behind the same `ClinicStore` interface).
- Shared storage for sessions and rate limits if more than one API instance runs.
- An SMS or e-mail provider implementing `Notifier`, with delivery status stored per reminder.
- Data-retention and export tools for patient data, and a compliance review for the country of operation.
- Breaks, holidays and buffers between appointments per practitioner.
