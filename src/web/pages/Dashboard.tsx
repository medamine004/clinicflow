import type { Report } from "../../domain/reports.ts";
import { StackedColumns } from "../charts.tsx";
import type { Column } from "../charts.tsx";
import { amount, dayLabel, longDate, shortDate, stamp, STATUS_LABEL, timeRange } from "../format.ts";
import { practitionerName, serviceName, useSession } from "../session.tsx";
import { Empty, Icon, Load, useAsync } from "../ui.tsx";

export const OUTCOME_SERIES = [
  { name: "Completed", color: "var(--series-1)" },
  { name: "No-show", color: "var(--series-2)" },
  { name: "Cancelled", color: "var(--series-3)" },
];

export function outcomeColumns(r: Report): Column[] {
  return r.days.map((d) => ({ label: r.days.length > 10 ? shortDate(d.date) : dayLabel(d.date).weekday, full: longDate(d.date), values: [d.completed, d.noShow, d.cancelled] }));
}

export function Dashboard() {
  const s = useSession();
  const state = useAsync(() => s.api.call("dashboard"), [s.api]);
  const first = s.user.name.replace(/^Dr\.\s*/, "").split(" ")[0];
  const hour = s.api.minuteNow() / 60;
  const greet = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";

  return (
    <>
      <div className="page-head">
        <div><h1>{greet}, {first}</h1><p>{longDate(s.api.today())} · {s.clinic.name}</p></div>
        {s.can("appointments.manage") && <a className="btn primary" href="#/app/schedule?new=1"><Icon name="plus" />New appointment</a>}
      </div>
      <Load state={state} rows={6}>
        {(d) => {
          const week = d.week.totals;
          const attended = week.completed + week.noShow;
          return (
            <>
              <div className="grid kpis">
                <div className="card kpi"><span className="label"><Icon name="calendar" />Today</span><span className="value">{d.today.filter((a) => a.status !== "cancelled").length}</span><span className="sub">{d.counts.booked} still to come · {d.counts.completed} completed</span></div>
                <div className="card kpi"><span className="label"><Icon name="check" />Attendance, last 7 days</span><span className="value">{attended ? Math.round(d.week.attendanceRate * 100) + "%" : "–"}</span><span className="sub">{week.noShow} no-show{week.noShow === 1 ? "" : "s"} of {attended} visits due</span></div>
                {d.outstanding && <div className="card kpi"><span className="label"><Icon name="receipt" />Unpaid invoices</span><span className="value">{d.outstanding.count}</span><span className="sub">{amount(d.outstanding.totalCents, s.clinic.currency)} outstanding</span></div>}
                {s.can("reports.read") && <div className="card kpi"><span className="label"><Icon name="chart" />Collected, last 7 days</span><span className="value">{amount(week.revenueCents, s.clinic.currency).replace(/\.00 /, " ")}</span><span className="sub">Paid invoices by payment date</span></div>}
                {!d.outstanding && <div className="card kpi"><span className="label"><Icon name="users" />Seen this week</span><span className="value">{week.completed}</span><span className="sub">Completed visits, last 7 days</span></div>}
              </div>

              <div className="grid two">
                <section className="card" aria-labelledby="today-h">
                  <div className="card-head"><h2 id="today-h">Today’s appointments</h2><a href="#/app/schedule" className="small">Open schedule</a></div>
                  {d.today.length === 0 ? <Empty icon="calendar" title="Nothing booked today" /> : (
                    <ul className="list">
                      {d.today.map((a) => (
                        <li key={a.id}>
                          <span className="time">{timeRange(a.startMin, a.endMin).split("–")[0]}</span>
                          <span className="who">
                            {a.patientId && s.can("patients.read") ? <a href={`#/app/patients/${a.patientId}`}><strong>{a.patientName}</strong></a> : <strong>{a.patientName}</strong>}
                            <small>{serviceName(s.clinic, a.serviceId)} · {practitionerName(s.clinic, a.practitionerId)}</small>
                          </span>
                          <span className={`badge ${a.status}`}>{STATUS_LABEL[a.status]}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
                <div className="grid">
                  {d.remindersDue !== null && d.remindersDue > 0 && (
                    <div className="alert warn"><Icon name="bell" /><div style={{ flex: 1 }}>{d.remindersDue} reminder{d.remindersDue === 1 ? " is" : "s are"} due for upcoming visits.</div><a className="btn sm" href="#/app/reminders">Review</a></div>
                  )}
                  <section className="card">
                    <StackedColumns title="Visit outcomes, last 7 days" series={OUTCOME_SERIES} data={outcomeColumns(d.week)} />
                  </section>
                  {d.recentActivity && (
                    <section className="card" aria-labelledby="act-h">
                      <div className="card-head"><h2 id="act-h">Recent activity</h2><a href="#/app/audit" className="small">Audit log</a></div>
                      <ul className="list">
                        {d.recentActivity.slice(0, 5).map((e) => (
                          <li key={e.id}><span className="who"><strong>{e.actorName}</strong><small>{e.action}{e.detail ? ` · ${e.detail}` : ""}</small></span><small className="muted">{stamp(e.at)}</small></li>
                        ))}
                      </ul>
                    </section>
                  )}
                </div>
              </div>
            </>
          );
        }}
      </Load>
    </>
  );
}
