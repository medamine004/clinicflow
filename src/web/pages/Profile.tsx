import { useState } from "react";
import type { FormEvent } from "react";
import { permissionsOf, ROLE_LABEL } from "../../domain/permissions.ts";
import { useSession } from "../session.tsx";
import { Field, useAction } from "../ui.tsx";

export function ProfilePage() {
  const s = useSession();
  const nameAct = useAction();
  const pwAct = useAction();
  const [name, setName] = useState(s.user.name);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [mismatch, setMismatch] = useState(false);

  async function saveName(e: FormEvent) {
    e.preventDefault();
    if (await nameAct.run(() => s.api.call("updateProfile", { name }), "Name updated")) await s.refresh();
  }
  async function savePassword(e: FormEvent) {
    e.preventDefault();
    setMismatch(next !== confirm);
    if (next !== confirm) return;
    if (await pwAct.run(() => s.api.call("changePassword", { current, next }), "Password changed")) { setCurrent(""); setNext(""); setConfirm(""); }
  }
  const pwError = pwAct.error ? { ...pwAct.error, field: pwAct.error.field ?? (pwAct.error.message.toLowerCase().includes("current") ? "current" : undefined) } : null;

  return (
    <>
      <div className="page-head"><div><h1>Your profile</h1><p>{s.user.email} · {ROLE_LABEL[s.user.role]}</p></div></div>
      <div className="grid halves">
        <form className="card" onSubmit={saveName} noValidate>
          <h2>Name</h2>
          <Field label="Display name" name="name" value={name} onChange={setName} error={nameAct.error} />
          <div className="actions"><button className="btn primary" disabled={nameAct.busy || name === s.user.name}>Save</button></div>
        </form>
        <form className="card" onSubmit={savePassword} noValidate>
          <h2>Password</h2>
          <Field label="Current password" name="current" type="password" value={current} onChange={setCurrent} error={pwError} autoComplete="current-password" />
          <Field label="New password" name="next" type="password" value={next} onChange={setNext} error={pwError?.field === "next" || pwError?.field === "" ? pwError : null} hint="At least 12 characters." autoComplete="new-password" />
          <Field label="Repeat new password" name="confirm" type="password" value={confirm} onChange={setConfirm} error={mismatch ? { message: "The two passwords differ.", field: "confirm" } : null} autoComplete="new-password" />
          {pwAct.error && !pwError?.field && <p className="error">{pwAct.error.message}</p>}
          <div className="actions"><button className="btn primary" disabled={pwAct.busy || !current || !next}>Change password</button></div>
        </form>
      </div>
      <section className="card">
        <h2>What your role can do</h2>
        <p className="muted small" style={{ margin: "0.3rem 0 0.7rem" }}>Enforced by the server for every request, not only hidden in this interface.</p>
        <div style={{ display: "flex", gap: "0.4rem", flexWrap: "wrap" }}>{permissionsOf(s.user.role).map((p) => <code key={p}>{p}</code>)}</div>
      </section>
    </>
  );
}
