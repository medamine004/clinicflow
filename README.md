# ClinicFlow

Online appointment booking for a small clinic. Patients pick a service, a day and a free time, then get a booking reference and a cancellation code. Reception staff sign in to see the day's agenda per practitioner and mark visits as completed, no-show or cancelled.

**Live demo:** https://medamine004.github.io/clinicflow/  
The demo runs entirely in your browser with a fictional clinic and fictional patients (details below). Staff demo login: `reception@demo.clinicflow.test` / `demo-reception-2026`.

| Choose a time | Your details | Confirmed | Staff agenda |
|---|---|---|---|
| ![Choosing a time](docs/screenshots/1-time.jpg) | ![Patient details](docs/screenshots/2-details.jpg) | ![Booking confirmed](docs/screenshots/3-confirmed.jpg) | ![Staff agenda](docs/screenshots/4-staff-agenda.jpg) |

## What it does

**Patients**
- See services with duration, price and who performs them.
- Pick a day (next 14 days) and a free slot. Slots respect each practitioner's working hours, existing bookings, a one-hour booking notice and a 60-day booking window.
- Book with a name plus a phone number or e-mail. Arabic and accented names are accepted.
- Look up and cancel their own booking with the reference and the secret code, up to 2 hours before the start.

**Staff**
- Sign in (scrypt-hashed passwords, expiring bearer tokens, login rate limiting).
- Day agenda per practitioner with daily figures: booked, completed, no-shows, cancellations and the share of working time booked.
- Mark appointments completed or no-show (only after they start) or cancel them (also after the patient cutoff).

## Architecture

```
src/domain/   Pure TypeScript rules: slot generation, validation, cancellation and status rules.
src/data/     BookingService (rules + storage), MemoryStore, demo data.
server/       Node.js REST API (node:http), SQLite via node:sqlite, auth.
src/web/      React UI. One Api interface with two implementations:
              HttpApi  -> calls the REST API
              DemoApi  -> runs the same BookingService in the browser (localStorage)
```

The same `BookingService` and domain rules run on the server and in the demo, so the demo behaves like the real system. Details and trade-offs are in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

**Stack:** TypeScript, React 19, Vite, Node.js 22+ (`node:http`, `node:sqlite`, `node:crypto`), SQLite, Vitest, Testing Library, ESLint, GitHub Actions.

## REST API

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/api/clinic` | – | Services, practitioners and public booking rules |
| GET | `/api/slots?serviceId=&date=&practitionerId=` | – | Free slots for a day |
| POST | `/api/appointments` | – | Book; returns the appointment and a one-time cancellation code |
| POST | `/api/appointments/:id/lookup` | code | Patient looks up a booking |
| POST | `/api/appointments/:id/cancel` | code | Patient cancels before the cutoff |
| POST | `/api/auth/login` · `/api/auth/logout` | – / token | Staff session |
| GET | `/api/staff/agenda?date=` | token | Day agenda and statistics |
| POST | `/api/staff/appointments/:id/status` | token | `completed`, `no_show` or `cancelled` |

Errors always look like `{"error": {"code": "slot_unavailable", "message": "...", "field": "startMin"}}` with a matching HTTP status (400, 401, 404, 409, 413, 415, 429).

## Run it

Requires Node.js 22.18 or newer (TypeScript runs natively in Node, no build step for the server).

```bash
npm install
npm test                 # unit, integration and UI tests
npm run dev              # demo mode UI at http://localhost:5173
```

With the real API:

```bash
# terminal 1: API on :8787 with a staff account (choose your own password, 12+ characters)
CLINICFLOW_ADMIN_EMAIL=you@clinic.test CLINICFLOW_ADMIN_PASSWORD='choose-a-long-password' npm run api

# terminal 2: UI using the API
VITE_API_URL=http://localhost:8787 npm run dev
```

Environment variables: `CLINICFLOW_DB` (SQLite file, default `clinicflow.db`), `PORT`, `CLINICFLOW_ORIGINS` (CORS allow-list). No secrets are stored in the repository.

## Tests

`npm test` runs 53 tests:

| Suite | What it covers |
|---|---|
| `src/domain/scheduling.test.ts` (28) | Slot grid, working hours, overlaps, booking notice and window, validation, cancellation cutoff, outcomes, statistics |
| `src/data/service.test.ts` (5) | Rollback on failure, secret handling, demo data validity |
| `server/app.test.ts` (15) | Real HTTP server and SQLite: booking, **8 simultaneous requests for one slot → exactly one succeeds**, validation errors, body limits, cancellation codes, auth, rate limiting, session expiry, token hashing, CORS |
| `src/web/App.test.tsx` (5) | The UI driven like a user: full booking, field errors, cancel with code, staff sign-in and status change |

Coverage of domain, data and server code: 94% statements, 86% branches (`npm run test:coverage`). CI runs lint, typecheck, tests and the build on every push.

## Security notes

- Passwords hashed with scrypt; session tokens are random 256-bit values and only their SHA-256 is stored.
- Login limited to 5 attempts per 15 minutes per IP and e-mail (in memory; a multi-instance deployment would need a shared store).
- Cancellation codes are compared in constant time, and a wrong code gives the same answer as an unknown booking.
- Request bodies capped at 16 KB; JSON only; strict input validation; CORS allow-list; `no-store` on responses.
- Not included: HTTPS termination, e-mail/SMS reminders, audit log, GDPR export tools. These would be needed before real patient data.

## Status and limits

Working software with automated tests. It has **not** been used by a real clinic. The clinic, practitioners and patients in the demo are invented. Times are in the clinic's local time; multi-time-zone clinics are not supported.

## How this was built

This project was AI-generated under my direction. The code was written by an AI coding assistant (Claude, by Anthropic). I supervised the requirements, the architecture decisions, the testing and the review. Commits list me as author and maintainer, with Claude credited as co-author. Every number in this README comes from running the test suite.

## License

MIT
