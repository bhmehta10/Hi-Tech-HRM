import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/server/auth";
import { prisma } from "@/lib/server/db";
import { processMonth } from "@/lib/server/attendance-service";
import { monthSummaries } from "@/lib/server/payroll-service";
import { audit } from "@/lib/server/audit";
import { fmtDate, fmtDayYear, fmtMonth, isMonth, thisMonth } from "@/components/format";
import { Alert, Empty, PageHead, Person } from "@/components/ui";
import { Icon } from "@/components/Icon";

export const dynamic = "force-dynamic";

export default async function ReportsPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  await requireUser(["ADMIN"]);
  const sp = await searchParams;
  const month = isMonth(sp.month) ? sp.month : thisMonth();
  const [rows, lock] = await Promise.all([
    monthSummaries(month),
    prisma.attendanceLock.findUnique({ where: { month } }),
  ]);
  const missed = rows.reduce((n, r) => n + r.summary.missedPunch, 0);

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
    if (existing) await prisma.attendanceLock.delete({ where: { month: m } });
    else await prisma.attendanceLock.create({ data: { month: m, lockedBy: u.id } });
    await audit(u.id, existing ? "unlock" : "lock", "AttendanceLock", m);
    revalidatePath("/admin/reports");
    redirect(`/admin/reports?month=${m}`);
  }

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
      {missed > 0 && <Alert kind="warn">{missed} missed punch day(s) are counted as unpaid until they are corrected.</Alert>}

      <div className="grid" style={{ marginBottom: 18 }}>
        <div className="tile t-accent"><div className="stat">{rows.length}</div><div className="label">Employees</div></div>
        <div className="tile t-good"><div className="stat">{total((s) => s.paidDays)}</div><div className="label">Paid days</div></div>
        <div className="tile t-bad"><div className="stat">{total((s) => s.lopDays)}</div><div className="label">Loss of pay days</div></div>
        <div className="tile t-warn"><div className="stat">{total((s) => s.lateCount)}</div><div className="label">Late marks</div></div>
        <div className="tile t-info"><div className="stat">{total((s) => s.otHours)}</div><div className="label">Overtime hours</div></div>
      </div>

      <div className="card row">
        <div>
          <h2>Payroll for {fmtMonth(month)}</h2>
          <div className="muted">Lock the month first so the numbers stop changing, then work out pay and slips on the <a href={`/admin/payroll?month=${month}`}>Salary</a> page.</div>
        </div>
        <span className="spacer" />
        <form action={reprocess}><input type="hidden" name="month" value={month} /><button className="secondary" disabled={!!lock}><Icon name="refresh" />Re-process</button></form>
        <form action={toggleLock}><input type="hidden" name="month" value={month} /><button className="secondary"><Icon name="lock" />{lock ? "Unlock month" : "Lock month"}</button></form>
        <a href={`/api/export/tally?month=${month}`} className="btn"><Icon name="download" />Attendance for Tally</a>
      </div>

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
