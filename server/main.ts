// Starts the ClinicFlow API.
//   CLINICFLOW_DB            SQLite file (default ./clinicflow.db)
//   PORT                     default 8787
//   CLINICFLOW_ADMIN_EMAIL   creates/updates a staff admin at start-up ...
//   CLINICFLOW_ADMIN_PASSWORD ... with this password (min 12 characters)
//   CLINICFLOW_ORIGINS       comma-separated browser origins allowed by CORS
import { randomUUID } from "node:crypto";
import { demoClinic } from "../src/domain/seed.ts";
import { createApp } from "./app.ts";
import { hashPassword } from "./auth.ts";
import { SqliteDb } from "./db.ts";

const db = new SqliteDb(process.env.CLINICFLOW_DB ?? "clinicflow.db");
const email = process.env.CLINICFLOW_ADMIN_EMAIL;
const password = process.env.CLINICFLOW_ADMIN_PASSWORD;

if (email && password) {
  if (password.length < 12) {
    console.error("CLINICFLOW_ADMIN_PASSWORD must be at least 12 characters.");
    process.exit(1);
  }
  db.upsertStaff({ id: randomUUID(), email, name: "Clinic admin", role: "admin" }, hashPassword(password));
  console.log(`Staff account ready: ${email}`);
}

const port = Number(process.env.PORT ?? 8787);
const allowedOrigins = (process.env.CLINICFLOW_ORIGINS ?? "http://localhost:5173").split(",").map((s) => s.trim());
createApp({ db, clinic: demoClinic, allowedOrigins }).listen(port, () => {
  console.log(`ClinicFlow API on http://localhost:${port}`);
});
