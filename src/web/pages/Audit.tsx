import { useState } from "react";
import { stamp } from "../format.ts";
import { useSession } from "../session.tsx";
import { Empty, Load, useAsync } from "../ui.tsx";

const ENTITIES = ["", "appointment", "patient", "invoice", "reminder", "staff", "settings", "practitioner", "service"];

export function AuditPage() {
  const s = useSession();
  const [entity, setEntity] = useState("");
  const [actorId, setActorId] = useState("");
  const staff = useAsync(() => s.api.call("staff"), [s.api]);
  const state = useAsync(() => s.api.call("audit", { limit: 300, ...(entity ? { entity } : {}), ...(actorId ? { actorId } : {}) }), [s.api, entity, actorId]);
  return (
    <>
      <div className="page-head"><div><h1>Audit log</h1><p>Append-only record of changes and of who opened patient records. Newest first.</p></div></div>
      <div className="toolbar">
        <div className="field inline"><label htmlFor="au-entity">Type</label>
          <select id="au-entity" value={entity} onChange={(e) => setEntity(e.target.value)}>{ENTITIES.map((x) => <option key={x} value={x}>{x || "All types"}</option>)}</select></div>
        <div className="field inline"><label htmlFor="au-actor">Person</label>
          <select id="au-actor" value={actorId} onChange={(e) => setActorId(e.target.value)}>
            <option value="">Everyone</option>{(staff.data ?? []).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select></div>
      </div>
      <Load state={state} rows={10}>
        {(list) => list.length === 0 ? <div className="card"><Empty icon="shield" title="No entries for this filter" /></div> : (
          <div className="table-wrap" tabIndex={0}><table className="data">
            <caption className="sr-only">Audit entries</caption>
            <thead><tr><th scope="col">When</th><th scope="col">Who</th><th scope="col">Action</th><th scope="col">Record</th><th scope="col">Detail</th></tr></thead>
            <tbody>{list.map((e) => (
              <tr key={e.id}>
                <td className="num" style={{ whiteSpace: "nowrap" }}>{stamp(e.at)}</td>
                <td>{e.actorName}</td>
                <td><code>{e.action}</code></td>
                <td>{e.entity === "patient" && e.entityId !== "-" ? <a href={`#/app/patients/${e.entityId}`}>patient</a> : e.entity}</td>
                <td className="muted">{e.detail || "–"}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </Load>
    </>
  );
}
