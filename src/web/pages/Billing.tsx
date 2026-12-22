import { useState } from "react";
import type { Invoice } from "../../domain/types.ts";
import { amount, longDate, shortDate, stamp, STATUS_LABEL } from "../format.ts";
import { practitionerName, serviceName, useSession } from "../session.tsx";
import { Empty, Icon, Load, Modal, useAction, useAsync } from "../ui.tsx";

export function BillingPage() {
  const s = useSession();
  const [tab, setTab] = useState<"todo" | "invoices">("todo");
  const [status, setStatus] = useState<"" | Invoice["status"]>("");
  const [version, setVersion] = useState(0);
  const [voiding, setVoiding] = useState<Invoice | null>(null);
  const [paying, setPaying] = useState<Invoice | null>(null);
  const billable = useAsync(() => s.api.call("billable"), [s.api, version]);
  const invoices = useAsync(() => s.api.call("invoices", status ? { status } : {}), [s.api, status, version]);
  const act = useAction();
  const bump = () => setVersion((v) => v + 1);
  const cur = s.clinic.currency;

  return (
    <>
      <div className="page-head"><div><h1>Billing</h1><p>Invoice completed visits and record payments.</p></div></div>
      <div className="tabs" role="tablist" aria-label="Billing">
        <button role="tab" aria-selected={tab === "todo"} onClick={() => setTab("todo")}>To invoice{billable.data ? ` (${billable.data.length})` : ""}</button>
        <button role="tab" aria-selected={tab === "invoices"} onClick={() => setTab("invoices")}>Invoices</button>
      </div>
      {tab === "todo" && (
        <Load state={billable} rows={6}>
          {(list) => list.length === 0 ? <div className="card"><Empty icon="check" title="Every completed visit has an invoice" /></div> : (
            <div className="table-wrap" tabIndex={0}><table className="data">
              <caption className="sr-only">Completed visits without an invoice</caption>
              <thead><tr><th scope="col">Visit</th><th scope="col">Patient</th><th scope="col">Service</th><th scope="col" className="right">Price</th><th scope="col"><span className="sr-only">Action</span></th></tr></thead>
              <tbody>{list.map((a) => {
                const svc = s.clinic.services.find((x) => x.id === a.serviceId);
                return (
                  <tr key={a.id}>
                    <td className="num">{longDate(a.date)}</td>
                    <td>{a.patientName}</td>
                    <td>{serviceName(s.clinic, a.serviceId)}<small>{practitionerName(s.clinic, a.practitionerId)}</small></td>
                    <td className="right num">{svc ? amount(svc.priceCents, cur) : "–"}</td>
                    <td className="right"><button className="btn sm primary" disabled={act.busy} onClick={() => act.run(() => s.api.call("createInvoice", { appointmentId: a.id }), "Invoice issued").then((r) => r && bump())}>Issue invoice</button></td>
                  </tr>
                );
              })}</tbody>
            </table></div>
          )}
        </Load>
      )}
      {tab === "invoices" && (
        <>
          <div className="toolbar">
            <div className="segmented" role="group" aria-label="Status">
              {([["", "All"], ["issued", "Unpaid"], ["paid", "Paid"], ["void", "Void"]] as const).map(([k, l]) => (
                <button key={k} aria-pressed={status === k} onClick={() => setStatus(k)}>{l}</button>
              ))}
            </div>
          </div>
          <Load state={invoices} rows={8}>
            {(list) => {
              const total = list.filter((i) => i.status === "issued").reduce((t, i) => t + i.totalCents, 0);
              return list.length === 0 ? <div className="card"><Empty icon="receipt" title="No invoices with this status" /></div> : (
                <>
                  {total > 0 && <p className="muted small">{amount(total, cur)} unpaid in this list.</p>}
                  <div className="table-wrap" tabIndex={0}><table className="data">
                    <caption className="sr-only">Invoices</caption>
                    <thead><tr><th scope="col">Number</th><th scope="col">Patient</th><th scope="col">Issued</th><th scope="col" className="right">Amount</th><th scope="col">Status</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
                    <tbody>{list.map((i) => (
                      <tr key={i.id}>
                        <td className="num"><strong>{i.number}</strong><small>{i.lines.map((l) => l.description).join(", ")}</small></td>
                        <td>{i.patientName}</td>
                        <td className="num">{shortDate(i.issuedAt.slice(0, 10))}</td>
                        <td className="right num">{amount(i.totalCents, cur)}</td>
                        <td><span className={`badge ${i.status}`}>{STATUS_LABEL[i.status]}</span>{i.paidAt && <small>{i.paymentMethod} · {stamp(i.paidAt)}</small>}</td>
                        <td className="right">{i.status === "issued" && (
                          <span className="actions">
                            <button className="btn sm primary" onClick={() => setPaying(i)}>Record payment</button>
                            <button className="btn sm ghost" onClick={() => setVoiding(i)}>Void</button>
                          </span>
                        )}</td>
                      </tr>
                    ))}</tbody>
                  </table></div>
                </>
              );
            }}
          </Load>
        </>
      )}
      <Modal title={`Record payment${paying ? ` · ${paying.number}` : ""}`} open={!!paying} onClose={() => setPaying(null)}>
        {paying && <PayForm invoice={paying} onDone={() => { setPaying(null); bump(); }} />}
      </Modal>
      <Modal title={`Void invoice${voiding ? ` ${voiding.number}` : ""}`} open={!!voiding} onClose={() => setVoiding(null)}>
        {voiding && <VoidForm invoice={voiding} onDone={() => { setVoiding(null); bump(); }} />}
      </Modal>
    </>
  );
}

function PayForm({ invoice, onDone }: { invoice: Invoice; onDone: () => void }) {
  const s = useSession();
  const act = useAction();
  const [method, setMethod] = useState("card");
  return (
    <form onSubmit={async (e) => { e.preventDefault(); if (await act.run(() => s.api.call("payInvoice", { id: invoice.id, method }), "Payment recorded")) onDone(); }}>
      <p>{amount(invoice.totalCents, s.clinic.currency)}</p>
      <fieldset className="segmented" style={{ border: 0 }}>
        <legend className="sr-only">Payment method</legend>
        {["cash", "card", "transfer", "insurance"].map((m) => <button type="button" key={m} aria-pressed={method === m} onClick={() => setMethod(m)}>{m[0]!.toUpperCase() + m.slice(1)}</button>)}
      </fieldset>
      <div className="actions"><button className="btn primary" disabled={act.busy}><Icon name="check" />Mark as paid</button></div>
    </form>
  );
}

function VoidForm({ invoice, onDone }: { invoice: Invoice; onDone: () => void }) {
  const s = useSession();
  const act = useAction();
  const [reason, setReason] = useState("");
  return (
    <form onSubmit={async (e) => { e.preventDefault(); if (await act.run(() => s.api.call("voidInvoice", { id: invoice.id, reason }), "Invoice voided")) onDone(); }} noValidate>
      <p className="muted">A voided invoice keeps its number and stays in the records. The visit can then be invoiced again.</p>
      <div className="field"><label htmlFor="void-reason">Reason</label><input id="void-reason" value={reason} onChange={(e) => setReason(e.target.value)} aria-invalid={act.error?.field === "reason"} /></div>
      {act.error && <p className="error">{act.error.message}</p>}
      <div className="actions"><button className="btn danger" disabled={act.busy}>Void invoice</button></div>
    </form>
  );
}
