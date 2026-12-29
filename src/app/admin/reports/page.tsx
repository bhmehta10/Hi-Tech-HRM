import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/server/auth";
import { prisma } from "@/lib/server/db";
import { processMonth } from "@/lib/server/attendance-service";
import { monthSummaries } from "@/lib/server/payroll-service";
import { structuresFor } from "@/lib/server/salary-service";
import { reportAnswers } from "@/lib/server/attendance-report";
import { missedPunchesInMonth, remindMissedPunches } from "@/lib/server/notify";
import { dateOnly, monthDates, todayIst } from "@/lib/domain/time";
import { audit } from "@/lib/server/audit";
import { fmtDate, fmtDayYear, fmtMonth, isMonth, thisMonth } from "@/components/format";
import { Alert, CardHead, Empty, PageHead, Person } from "@/components/ui";
import { Icon } from "@/components/Icon";

export const dynamic = "force-dynamic";

/** Everything still open for a month that would make its pay wrong if the month were locked now. */
async function monthEndChecks(month: string) {
  const dates = monthDates(month);
  const [from, to] = [dateOnly(dates[0]), dateOnly(dates[dates.length - 1])];
  const [missed, leaves, punches, compOffs, structures, active] = await Promise.all([
    missedPunchesInMonth(month),
    prisma.leaveRequest.findMany({ where: { status: "PENDING", fromDate: { lte: to }, toDate: { gte: from } }, include: { employee: true } }),
    prisma.regularisation.findMany({ where: { status: "PENDING", date: { gte: from, lte: to } }, include: { employee: true } }),
    prisma.compOffClaim.findMany({ where: { status: "PENDING", date: { gte: from, lte: to } }, include: { employee: true } }),
    structuresFor(month),
    prisma.employee.findMany({ where: { active: true, joinDate: { lte: to } }, orderBy: { name: "asc" } }),
  ]);
  const noSalary = active.filter((e) => !structures.has(e.id) && e.role !== "ADMIN");
  const names = (rows: { employee: { name: string } }[]) => [...new Set(rows.map((r) => r.employee.name))].join(", ");
  const checks = [
    { ok: thisMonth() > month, label: "The month is over", detail: `${fmtMonth(month)} still has days to go. Lock it after the last day.` },
    {
      ok: missed.length === 0, label: "No missed punches left",
      detail: `${missed.reduce((n, m) => n + m.dates.length, 0)} day(s) still count as unpaid: ${missed.map((m) => `${m.employee.name} (${m.dates.length})`).join(", ")}.`,
      remind: missed.length > 0,
    },
    { ok: leaves.length === 0, label: "No leave waiting for approval", detail: `${leaves.length} request(s): ${names(leaves)}.`, link: "/approvals" },
    { ok: punches.length === 0, label: "No punch corrections waiting", detail: `${punches.length} request(s): ${names(punches)}.`, link: "/approvals" },
    { ok: compOffs.length === 0, label: "No comp-off claims waiting", detail: `${compOffs.length} claim(s): ${names(compOffs)}.`, link: "/approvals" },
    { ok: noSalary.length === 0, label: "Everyone has a salary structure", detail: `Missing for ${noSalary.map((e) => e.name).join(", ")}.`, link: `/admin/payroll?month=${month}` },
  ];
  return checks;
}

export default async function ReportsPage({ searchParams }: { searchParams: Promise<{ month?: string; msg?: string; n?: string }> }) {
  await requireUser(["ADMIN"]);
  const sp = await searchParams;
  const month = isMonth(sp.month) ? sp.month : thisMonth();
  const [rows, lock] = await Promise.all([
    monthSummaries(month),
    prisma.attendanceLock.findUnique({ where: { month } }),
  ]);
  const answers = await reportAnswers(month, todayIst());
  const checks = lock ? [] : await monthEndChecks(month);
  const open = checks.filter((c) => !c.ok);

  async function reprocess(form: FormData) {
    "use server";
    await requireUser(["ADMIN"]);
    const m = String(form.get("month"));
    if (isMonth(m)) await processMonth(m);
    revalidatePath("/admin/reports");
    redirect(`/admin/reports?month=${m}`);
  }

  async function toggleLock(form: FormData) {
    "use server";
    const u = await requireUser(["ADMIN"]);
    const m = String(form.get("month"));
    if (!isMonth(m)) return;
    const existing = await prisma.attendanceLock.findUnique({ where: { month: m } });
    // Locking with things still open needs the "lock anyway" tick, so nobody is underpaid by accident.
    if (!existing && form.get("anyway") !== "on" && (await monthEndChecks(m)).some((c) => !c.ok)) redirect(`/admin/reports?month=${m}&msg=open-items`);
    if (existing) await prisma.attendanceLock.delete({ where: { month: m } });
    else await prisma.attendanceLock.create({ data: { month: m, lockedBy: u.id } });
    await audit(u.id, existing ? "unlock" : "lock", "AttendanceLock", m);
    revalidatePath("/admin/reports");
    redirect(`/admin/reports?month=${m}`);
  }

  async function remind(form: FormData) {
    "use server";
    const u = await requireUser(["ADMIN"]);
    const m = String(form.get("month"));
    if (!isMonth(m)) return;
    const d = monthDates(m);
    const r = await remindMissedPunches(d[0], d[d.length - 1]);
    await audit(u.id, "remind", "MissedPunch", m, { sent: r.sent.length });
    const n = encodeURIComponent(JSON.stringify(r));
    redirect(`/admin/reports?month=${m}&msg=reminded&n=${n}`);
  }

  let reminded: { sent: string[]; noEmail: string[]; failed: string[]; notSetUp: boolean } | null = null;
  if (sp.msg === "reminded" && sp.n) try { reminded = JSON.parse(sp.n); } catch { /* ignore a mangled link */ }

  const total = (f: (s: (typeof rows)[number]["summary"]) => number) => Math.round(rows.reduce((n, r) => n + f(r.summary), 0) * 10) / 10;

  return (
    <>
      <PageHead title="Reports" sub={`Monthly attendance and payroll inputs · ${fmtMonth(month)}`}>
        <form method="get" className="inline">
          <label>Month<input type="month" name="month" defaultValue={month} /></label>
          <button className="secondary">Show</button>
        </form>
      </PageHead>

      {lock && <Alert kind="info">Locked for payroll on {fmtDayYear(fmtDate(lock.lockedAt))}. Unlock the month to make changes.</Alert>}

      <div className="grid" style={{ marginBottom: 18 }}>
        <div className="tile t-accent"><div className="stat">{rows.length}</div><div className="label">Employees</div></div>
        <div className="tile t-good"><div className="stat">{total((s) => s.paidDays)}</div><div className="label">Paid days</div></div>
        <div className="tile t-bad"><div className="stat">{total((s) => s.lopDays)}</div><div className="label">Loss of pay days</div></div>
        <div className="tile t-warn"><div className="stat">{total((s) => s.lateCount)}</div><div className="label">Late marks</div></div>
        <div className="tile t-info"><div className="stat">{total((s) => s.otHours)}</div><div className="label">Overtime hours</div></div>
      </div>

      {sp.msg === "open-items" && <Alert kind="error">The month was not locked: some things below are still open. Sort them out first, or tick &quot;Lock anyway&quot;.</Alert>}
      {reminded && (
        reminded.notSetUp
          ? <Alert kind="warn">Reminders can&apos;t be emailed until email is set up on the <a href="/admin/email">Email and backup</a> page.</Alert>
          : <Alert kind={reminded.failed.length ? "warn" : undefined}>
              {reminded.sent.length ? `Reminder emailed to ${reminded.sent.join(", ")}.` : "No reminders were emailed."}
              {reminded.noEmail.length > 0 && ` No email address for ${reminded.noEmail.join(", ")}: please tell them yourself.`}
              {reminded.failed.length > 0 && ` Sending failed for ${reminded.failed.join(", ")}.`}
            </Alert>
      )}

      <div className="card">
        <div className="row">
          <div>
            <h2>Payroll for {fmtMonth(month)}</h2>
            <div className="muted">{lock ? <>Locked. Work out pay and slips on the <a href={`/admin/payroll?month=${month}`}>Salary</a> page.</> : <>Check the list below, lock the month so the numbers stop changing, then work out pay on the <a href={`/admin/payroll?month=${month}`}>Salary</a> page.</>}</div>
          </div>
          <span className="spacer" />
          <form action={reprocess}><input type="hidden" name="month" value={month} /><button className="secondary" disabled={!!lock}><Icon name="refresh" />Re-process</button></form>
          <a href={`/api/export/tally?month=${month}`} className="btn secondary"><Icon name="download" />Attendance for Tally</a>
        </div>

        {!lock && (
          <>
            <h3 className="sub-head">Before you lock {fmtMonth(month)}</h3>
            <ul className="checklist">
              {checks.map((c) => (
                <li key={c.label} className={c.ok ? "ok" : "todo"}>
                  <Icon name={c.ok ? "check" : "alert"} />
                  <div>
                    <b>{c.label}</b>
                    {!c.ok && <div className="muted">{c.detail}{"link" in c && c.link && <> <a href={c.link}>Open</a></>}</div>}
                    {!c.ok && "remind" in c && c.remind && (
                      <form action={remind} style={{ marginTop: 8 }}>
                        <input type="hidden" name="month" value={month} />
                        <button className="small secondary"><Icon name="mail" />Email them a reminder</button>
                      </form>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}

        <form action={toggleLock} className="row" style={{ marginTop: 14 }}>
          <input type="hidden" name="month" value={month} />
          {!lock && open.length > 0 && <label className="check"><input type="checkbox" name="anyway" />Lock anyway ({open.length} still open)</label>}
          <span className="spacer" />
          <button className={lock || open.length ? "secondary" : undefined}><Icon name="lock" />{lock ? "Unlock month" : "Lock month"}</button>
        </form>
      </div>

      {answers && (
        <div className="card">
          <CardHead icon="check" title="Who has checked their attendance" />
          <p className="sub">Everyone can check their own {fmtMonth(month)} report and send corrections until {fmtDayYear(answers.deadline)}. {answers.emailOn ? "It is emailed on the 1st, with a reminder on the last day to anyone who has not answered." : "Email is not on yet, so people see it only when they open the HRM."}</p>
          <div className="list">
            {answers.people.map((a) => (
              <div key={a.id}>
                <Person name={a.name} sub={[a.open ? `${a.open} day${a.open === 1 ? "" : "s"} to look at` : "Nothing to look at", !a.hasEmail && "no email address", a.reminded && "reminded"].filter(Boolean).join(" · ")} />
                <span className="spacer" />
                <a href={`/attendance?emp=${a.id}&month=${month}`} className={`badge ${a.answer === "none" ? "s-PENDING" : "s-PRESENT"}`}>{a.answer === "confirmed" ? "Says it is right" : a.answer === "correction" ? "Sent a correction" : "No answer yet"}</a>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="card flush table-wrap">
        <table>
          <thead><tr><th>Employee</th><th className="num">Present</th><th className="num">Half</th><th className="num">Paid leave</th><th className="num">LWP</th><th className="num">Off / Hol</th><th className="num">Absent</th><th className="num">Missed</th><th className="num">Paid days</th><th className="num">LOP</th><th className="num">Late</th><th className="num">OT hrs</th></tr></thead>
          <tbody>
            {rows.map(({ code, name, summary: s }) => (
              <tr key={code}>
                <td><Person name={name} sub={code} /></td><td className="num">{s.present}</td><td className="num">{s.halfDays}</td><td className="num">{s.paidLeave}</td><td className="num">{s.unpaidLeave}</td>
                <td className="num">{s.weeklyOffs + s.holidays}</td><td className="num">{s.absent || "–"}</td><td className="num">{s.missedPunch ? <span className="error">{s.missedPunch}</span> : "–"}</td><td className="num"><strong>{s.paidDays}</strong></td>
                <td className="num">{s.lopDays || "–"}</td><td className="num">{s.lateCount || "–"}</td><td className="num">{s.otHours || "–"}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {rows.length === 0 && <Empty icon="chart">No employees to report on yet.</Empty>}
      </div>
    </>
  );
}
