# Architecture

## Layers

```
          ┌──────────────── React UI (src/web) ────────────────┐
          │ BookingFlow · ManageBooking · StaffPanel           │
          └───────────────┬───────────────────┬────────────────┘
                          │ Api interface      │
                 ┌────────▼───────┐   ┌────────▼────────┐
                 │ HttpApi        │   │ DemoApi         │
                 │ fetch → REST   │   │ in the browser  │
                 └────────┬───────┘   └────────┬────────┘
                          │                    │
      ┌───────────────────▼──────┐   ┌─────────▼─────────┐
      │ server/app.ts (node:http)│   │ BookingService     │
      │ auth, validation, errors │   │ + MemoryStore      │
      │ BookingService           │   │ (localStorage)     │
      │ + SqliteDb (node:sqlite) │   └────────────────────┘
      └──────────────────────────┘
                 both use src/domain (pure rules, no I/O)
```

## Decisions

**Pure domain module.** `src/domain/scheduling.ts` has no I/O and takes "now" as a parameter. That makes the rules easy to test (28 unit tests with fixed dates) and lets the browser demo reuse them unchanged.

**Store interface with transactions.** `BookingService.book` re-reads the day's appointments and inserts inside `store.transaction`. In SQLite this is `BEGIN IMMEDIATE`, which takes the write lock first, so two requests for the same slot are serialised and the second one sees the first booking. The integration test fires 8 simultaneous requests and expects exactly one success.

**No framework on the server.** `node:http` with a small router keeps the dependency list empty at runtime (production dependencies are only React and React DOM for the UI). Node 22.18+ runs the TypeScript files directly.

**Dates as calendar strings, times as minutes.** Appointments are stored as `YYYY-MM-DD` plus minutes after midnight in the clinic's local time. Weekdays are computed in UTC from the date string, so the browser's own time zone cannot shift a booking to another day.

**Secrets.** The patient's cancellation code is returned once at booking and never included in listings. Session tokens are stored only as SHA-256 hashes. Passwords use scrypt with a random salt.

**Demo mode is explicit.** When no `VITE_API_URL` is set at build time the UI uses `DemoApi` and shows a banner. Staff sign-in in demo mode checks published demo credentials in the browser; this is stated on the sign-in screen.

## What would change for production

- Put the API behind HTTPS (reverse proxy) and set `CLINICFLOW_ORIGINS` to the real site.
- Move rate limiting and sessions to a shared store if more than one API instance runs.
- Add reminders (e-mail/SMS), an audit log of staff actions, and data-retention rules for patient data.
- Per-practitioner breaks, holidays and service-specific buffers.
