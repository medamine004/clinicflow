import { useState } from "react";
import { addDays } from "../../domain/time.ts";
import { HBars, StackedColumns } from "../charts.tsx";
import { amount, longDate, shortDate } from "../format.ts";
import { useSession } from "../session.tsx";
import { Load, useAsync } from "../ui.tsx";
import { OUTCOME_SERIES, outcomeColumns } from "./Dashboard.tsx";

export function ReportsPage() {
  const s = useSession();
  const today = s.api.today();
  const [days, setDays] = useState(30);
  const from = addDays(today, -(days - 1));
  const state = useAsync(() => s.api.call("report", { from, to: today }), [s.api, from, today]);
  const cur = s.clinic.currency;
  return (
    <>
      <div className="page-head">
        <div><h1>Reports</h1><p>{longDate(from)} to {longDate(today)}</p></div>
        <div className="segmented" role="group" aria-label="Period">
          {[7, 30, 90].map((d) => <button key={d} aria-pressed={days === d} onClick={() => setDays(d)}>Last {d} days</button>)}
        </div>
      </div>
      <Load state={state} rows={8}>
        {(r) => {
          const due = r.totals.completed + r.totals.noShow;
          return (
            <>
              <div className="grid kpis">
                <div className="card kpi"><span className="label">Completed visits</span><span className="value">{r.totals.completed}</span><span className="sub">{r.totals.appointments} appointments in the period</span></div>
                <div className="card kpi"><span className="label">Attendance</span><span className="value">{due ? Math.round(r.attendanceRate * 100) + "%" : "–"}</span><span className="sub">{r.totals.noShow} no-shows · {r.totals.cancelled} cancelled</span></div>
                <div className="card kpi"><span className="label">Collected</span><span className="value">{amount(r.totals.revenueCents, cur)}</span><span className="sub">Paid invoices, by payment date</span></div>
                <div className="card kpi"><span className="label">Unpaid now</span><span className="value">{amount(r.totals.outstandingCents, cur)}</span><span className="sub">All issued, unpaid invoices</span></div>
              </div>
              <section className="card"><StackedColumns title="Visit outcomes per day" series={OUTCOME_SERIES} data={outcomeColumns(r)} /></section>
              <section className="card">
                <StackedColumns
                  title={`Collected per day (${cur})`}
                  series={[{ name: "Collected", color: "var(--series-1)" }]}
                  data={r.days.map((d) => ({ label: shortDate(d.date), full: longDate(d.date), values: [Math.round(d.revenueCents / 100)] }))}
                />
              </section>
              <div className="grid halves">
                <section className="card">
                  <HBars title="Practitioner utilisation" valueLabel="Booked share of working hours" max={1}
                    format={(v) => `${Math.round(v * 100)}%`}
                    rows={r.byPractitioner.map((p) => ({ label: p.name, value: p.utilisation, sub: `${Math.round(p.bookedMinutes / 60)} of ${Math.round(p.capacityMinutes / 60)} hours booked` }))} />
                </section>
                <section className="card">
                  <HBars title="Visits by service" valueLabel="Visits (not cancelled)"
                    rows={[...r.byService].sort((a, b) => b.count - a.count).map((x) => ({ label: x.name, value: x.count, sub: `${amount(x.revenueCents, cur)} collected` }))} />
                </section>
              </div>
            </>
          );
        }}
      </Load>
    </>
  );
}
