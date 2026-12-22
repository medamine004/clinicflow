import { useState } from "react";
import { formatTime, longDate, stamp, STATUS_LABEL } from "../format.ts";
import { useSession } from "../session.tsx";
import { Empty, Icon, Load, useAction, useAsync, useToast } from "../ui.tsx";

export function RemindersPage() {
  const s = useSession();
  const [version, setVersion] = useState(0);
  const state = useAsync(() => s.api.call("reminders"), [s.api, version]);
  const act = useAction();
  const toast = useToast();
  return (
    <>
      <div className="page-head">
        <div><h1>Reminders</h1><p>Prepared {s.clinic.reminderLeadHours} hours before each visit, for patients who agreed to them.</p></div>
        <button className="btn primary" disabled={act.busy} onClick={() => act.run(() => s.api.call("generateReminders"), undefined).then((r) => { if (r) { toast(r.length ? `${r.length} reminder${r.length === 1 ? "" : "s"} prepared` : "No reminders are due right now"); setVersion((v) => v + 1); } })}>
          <Icon name="bell" />Prepare due reminders
        </button>
      </div>
      <div className="alert info"><Icon name="alert" /><div>
        <strong>No SMS or e-mail provider is connected.</strong> Reminders are prepared and stored with their text, and marked
        “Not sent”. Connecting a provider (for example an SMS gateway) is a deployment step; the code has a <code>Notifier</code> interface for it.
      </div></div>
      <Load state={state} rows={6}>
        {(list) => list.length === 0 ? <div className="card"><Empty icon="bell" title="No reminders yet">Prepare reminders to see them here.</Empty></div> : (
          <div className="table-wrap" tabIndex={0}><table className="data">
            <caption className="sr-only">Reminders</caption>
            <thead><tr><th scope="col">Patient</th><th scope="col">Visit</th><th scope="col">Message</th><th scope="col">Status</th></tr></thead>
            <tbody>{list.map((r) => {
              const [date, min] = r.when.split(" ");
              return (
                <tr key={r.id}>
                  <td>{r.patientName}<small>{r.channel.toUpperCase()} · {r.to}</small></td>
                  <td className="num">{date ? longDate(date) : "–"}<small>{min ? formatTime(Number(min)) : ""}</small></td>
                  <td style={{ maxWidth: 420 }}>{r.body}</td>
                  <td><span className={`badge ${r.status}`}>{STATUS_LABEL[r.status]}</span><small>{stamp(r.updatedAt)}</small></td>
                </tr>
              );
            })}</tbody>
          </table></div>
        )}
      </Load>
    </>
  );
}
