# ClinicFlow

[![CI](https://github.com/medamine004/clinicflow/actions/workflows/ci.yml/badge.svg)](https://github.com/medamine004/clinicflow/actions/workflows/ci.yml) · [Architecture diagram](docs/ARCHITECTURE.md)

Clinic management for a small practice: online booking, the staff schedule, patient records with private clinical notes, billing, reminders, reports and an audit log, with separate roles for administrators, reception and practitioners.

**Live demo:** https://medamine004.github.io/clinicflow/  
The demo runs entirely in your browser with a fictional clinic, fictional staff and fictional patients. The sign-in page has one-click demo accounts for each role.

![Dashboard](docs/screenshots/dashboard.png)

| Schedule | Patient record | Reports |
|---|---|---|
| ![Day schedule per practitioner](docs/screenshots/schedule.png) | ![Patient record](docs/screenshots/patient-record.png) | ![Reports](docs/screenshots/reports.png) |

| Billing | Dark theme | Patient booking |
|---|---|---|
| ![Invoices](docs/screenshots/billing.png) | ![Dashboard in dark theme](docs/screenshots/dashboard-dark.png) | ![Choosing a time](docs/screenshots/1-time.jpg) |

## What it does

**Patients (public pages)**
- Choose a service, a day and a free time. Times respect working hours, existing bookings, the clinic's notice period and booking window.
- Receive a booking reference and a cancellation code; find and cancel the booking online up to the clinic's cut-off (2 hours by default).
- A repeat booking with the same name and phone (or e-mail) is linked to the existing patient record.

**Staff app**
- **Dashboard:** today's appointments, attendance and no-shows over 7 days, unpaid invoices, money collected, reminders due, recent activity.
- **Schedule:** day planner with one column per practitioner, shaded non-working time and a current-time line, plus the same data as an accessible list. Book for new or existing patients, move appointments to another free time, cancel, and mark visits completed or no-show (only once they have started).
- **Patients:** searchable, sortable, filterable list; record with visit history, contact details, reminder consent and invoices.
- **Clinical notes:** written and read by practitioners only. Administrators and reception never receive them from the API.
- **Billing:** invoices issued from completed visits, numbered without gaps per year (`CF-2026-0001`), marked paid (cash, card, transfer, insurance) or voided with a reason. One active invoice per visit, enforced by a unique index in the database.
- **Reminders:** prepared for consenting patients a set number of hours before each visit (SMS if a phone number exists, otherwise e-mail).
- **Reports:** completed visits, attendance, money collected and unpaid totals over 7, 30 or 90 days; visit outcomes and income per day; practitioner utilisation (booked share of working hours); visits by service. Every chart has a table view.
- **Audit log:** append-only list of every change and of every opening of a patient record, filterable by type and person.
- **Settings:** booking rules, currency and invoice prefix, practitioners and their working hours, services and prices, and staff accounts (create, change role, deactivate).
- **Profile:** change display name and password.
- Light and dark themes, keyboard navigation, mobile layout.

### Roles

| | Administrator | Reception | Practitioner |
|---|:-:|:-:|:-:|
| Schedule, book, move, cancel | ✓ | ✓ | own schedule, read only |
| Record completed / no-show | ✓ | ✓ | own visits |
| Patient list and records | ✓ | ✓ | own patients |
| Clinical notes | – | – | ✓ |
| Billing and reminders | ✓ | ✓ | – |
| Reports | ✓ | ✓ | – |
| Audit log, settings, staff accounts | ✓ | – | – |

The roles are enforced in one service layer (`src/data/clinicService.ts`) on every request. The interface only hides what the server would refuse anyway.

## What it does not do

- **No message is ever sent.** No SMS or e-mail provider is configured, so prepared reminders are stored with the status "Not sent: no provider". Sending needs a provider and its credentials; the code has a `Notifier` interface for it.
- **No online payments.** Billing records payments taken at the desk.
- **Not certified** for any health-data regulation. A real deployment would need hosting with encryption, backups, data-retention rules and a compliance review.
- **Not used by a real clinic.** The clinic, staff and patients in the demo are invented, and the demo data is regenerated around today's date.

## Architecture

```
src/domain/   Pure rules, no I/O: slots, permissions, billing, reminders, reports, zod schemas
src/data/     ClinicService (roles, validation, transactions, audit) on a ClinicStore interface
              MemoryClinicStore (demo) · operations.ts (one table of API operations)
server/       Node.js REST API (node:http) · SqliteDb (node:sqlite) with versioned migrations
src/web/      React app · Api interface with two implementations:
              HttpApi -> REST API       DemoApi -> the same ClinicService in the browser
e2e/          Playwright browser tests with axe-core accessibility checks
```

The server and the browser demo run the same `ClinicService`, so the demo enforces the same roles, validation and audit rules as the API. Design decisions and the production checklist are in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

**Stack:** TypeScript (strict), React 19, Vite, zod, Node.js 22.18+ (`node:http`, `node:sqlite`, `node:crypto`), SQLite, Vitest, Testing Library, Playwright, axe-core, ESLint, GitHub Actions.

## REST API

Staff endpoints need `Authorization: Bearer <token>` from `POST /api/auth/login`. Errors are always `{"error": {"code", "message", "field?"}}` with a matching status (400, 401, 403, 404, 409, 413, 415, 429, 501).

| Area | Endpoints |
|---|---|
| Public booking | `GET /api/clinic` · `GET /api/slots` · `POST /api/appointments` (rate-limited) · `POST /api/appointments/:id/lookup` · `POST /api/appointments/:id/cancel` |
| Session | `POST /api/auth/login` · `POST /api/auth/logout` · `GET /api/v2/me` |
| Schedule | `GET /api/v2/dashboard` · `GET /api/v2/schedule` · `GET /api/v2/slots` · `POST /api/v2/appointments` · `POST /api/v2/appointments/:id/reschedule` · `POST /api/v2/appointments/:id/status` |
| Patients | `GET/POST /api/v2/patients` · `GET/PUT /api/v2/patients/:id` · `POST /api/v2/patients/:id/notes` |
| Billing | `GET /api/v2/billable` · `GET/POST /api/v2/invoices` · `POST /api/v2/invoices/:id/pay` · `POST /api/v2/invoices/:id/void` |
| Reminders | `GET /api/v2/reminders` · `POST /api/v2/reminders/generate` · `POST /api/v2/reminders/dispatch` (501 without a provider) |
| Admin | `GET /api/v2/reports` · `GET /api/v2/audit` · `GET/PUT /api/v2/settings` · `POST /api/v2/practitioners` · `POST /api/v2/services` · `GET/POST /api/v2/staff` · `PUT /api/v2/staff/:id` |
| Profile | `PUT /api/v2/profile` · `POST /api/v2/profile/password` |

The v1 endpoints (`/api/staff/agenda`, `/api/staff/appointments/:id/status`) still work and now apply the same role checks.

## Run it

Requires Node.js 22.18 or newer (the server's TypeScript runs natively, no build step).

```bash
npm install
npm test                 # unit, integration and UI tests (Vitest)
npm run dev              # demo mode at http://localhost:5173
```

With the real API and database:

```bash
# terminal 1: API on :8787; creates or updates an admin account from these variables (12+ character password)
CLINICFLOW_ADMIN_EMAIL=you@clinic.test CLINICFLOW_ADMIN_PASSWORD='choose-a-long-password' npm run api

# terminal 2: the UI using the API
VITE_API_URL=http://localhost:8787 npm run dev
```

Other variables: `CLINICFLOW_DB` (SQLite file, default `clinicflow.db`), `PORT`, `CLINICFLOW_ORIGINS` (CORS allow-list). The database schema migrates itself on start; a v1 database is upgraded in place. No secrets are stored in the repository.

Browser tests: `npm run build && npm run test:e2e` (uses the installed Microsoft Edge locally, Playwright's Chromium in CI).

## Tests

**87 Vitest tests** (`npm test`):

| Suite | Tests | What it covers |
|---|--:|---|
| `src/domain/scheduling.test.ts` | 28 | Slot grid, working hours, overlaps, notice and window, validation, cancellation cut-off, outcomes |
| `src/data/service.test.ts` | 5 | Rollback on failure, secret handling, demo data validity |
| `src/data/clinicService.test.ts` | 19 | Roles and practitioner scope, clinical-note privacy, audit entries, validation, invoice rules and numbering, reminders, staff safeguards (no self-lockout, keep one admin), reports |
| `server/app.test.ts` | 15 | Real HTTP server and SQLite: booking, **8 simultaneous requests for one slot → exactly one succeeds**, body limits, cancellation codes, auth, rate limits, session expiry, token hashing, CORS |
| `server/v2.test.ts` | 10 | v1 → v2 database migration, append-only audit table, permissions per role over HTTP, notes privacy, one invoice per visit via API and database, reminders without a provider (501), deactivation ends sessions, booking rate limit |
| `src/web/App.test.tsx` | 10 | The app driven like a user: booking and cancelling, field errors, sign-in, role-based pages, notes, invoicing and payment, reminders, theme |

Coverage of domain, data and server code: 88.9% statements, 81.2% branches, 90.7% functions (`npm run test:coverage`).

**13 Playwright browser tests** (`npm run test:e2e`, desktop 1280×800 and Pixel 7 mobile): patient booking and cancellation, reception booking from the schedule, role restrictions, mobile navigation, and an **axe-core WCAG 2.1 AA check of every staff page in light and dark themes** plus a check that no page scrolls sideways.

CI runs lint, type checking, the Vitest suite, the dependency audit, the build, the browser tests, and then deploys the demo.

## Security notes

- Passwords hashed with scrypt; session tokens are random 256-bit values stored only as SHA-256 hashes; deactivating a user ends their sessions.
- Login limited to 5 attempts per 15 minutes per IP and e-mail; public booking limited to 20 per 10 minutes per IP (in memory; several instances would need a shared store).
- Staff inputs validated with zod schemas shared by the API and the demo, public booking input by the domain rules; request bodies capped at 16 KB; JSON only; CORS allow-list.
- Audit table is append-only: database triggers reject updates and deletes.
- Cancellation codes compared in constant time; a wrong code answers like an unknown booking.

## How this was built

This project was AI-generated under my direction. The code was written by an AI coding assistant (Claude, by Anthropic). I supervised the requirements, the architecture decisions, the testing and the review. Commits list me as author and maintainer, with Claude credited as co-author. Every number in this README comes from running the test suites.

## License

MIT
