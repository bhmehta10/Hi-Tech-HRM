import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/server/auth";
import { prisma } from "@/lib/server/db";
import { addDays, dateOnly, istDateString, istDateTime, monthDates, todayIst } from "@/lib/domain/time";
import Link from "next/link";
import { REGULARISE_PER_MONTH } from "@/lib/domain/leave-policy";
import { withinCorrectionTime } from "@/lib/domain/attendance-report";
import { isMonthLocked } from "@/lib/server/attendance-service";
import { liveStatus, StatusBadge } from "@/components/StatusBadge";
import { fmtDay, fmtHours, fmtMonth, fmtTime, isMonth, thisMonth } from "@/components/format";
import { notifyRequest } from "@/lib/server/notify";
import { Alert, CardHead, Empty, PageHead } from "@/components/ui";

export const dynamic = "force-dynamic";

export default async function AttendancePage({
  searchParams,
}: { searchParams: Promise<{ month?: string; emp?: string; msg?: string; date?: string }> }) {
  const user = await requireUser();
  const sp = await searchParams;
  const month = isMonth(sp.month) ? sp.month : thisMonth();
  let employeeId = user.id;
  const viewable =
    user.role === "ADMIN"
      ? await prisma.employee.findMany({ where: { active: true }, orderBy: { code: "asc" } })
      : user.role === "MANAGER"
        ? await prisma.employee.findMany({ where: { OR: [{ id: user.id }, { managerId: user.id }] }, orderBy: { code: "asc" } })
        : [];
  if (sp.emp && viewable.some((e) => e.id === Number(sp.emp))) employeeId = Number(sp.emp);

  const dates = monthDates(month);
  const days = await prisma.attendanceDay.findMany({
    where: { employeeId, date: { gte: dateOnly(dates[0]), lte: dateOnly(dates[dates.length - 1]) } },
    orderBy: { date: "asc" },
  });
  // Days with a phone punch at a work site get a "Phone" mark, so HR can tell them apart.
  const phoneDays = new Set(
    (await prisma.rawPunch.findMany({
      where: { employeeId, source: "location", punchTime: { gte: istDateTime(dates[0], "00:00"), lt: istDateTime(addDays(dates[dates.length - 1], 1), "00:00") } },
      select: { punchTime: true },
    })).map((p) => istDateString(p.punchTime)),
  );

  async function regularise(form: FormData) {
    "use server";
    const u = await requireUser();
    const date = String(form.get("date"));
    const inTime = String(form.get("inTime"));
    const outTime = String(form.get("outTime"));
    const reason = String(form.get("reason") ?? "").trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(inTime) || !/^\d{2}:\d{2}$/.test(outTime) || !reason)
      redirect("/attendance?msg=invalid");
    if (await isMonthLocked(date)) redirect("/attendance?msg=locked");
    // Policy: within 3 working days of the date, at most 3 corrections a month. Last month also stays
    // open until the 3rd, while people check their monthly report.
    const today = todayIst();
    const holidays = await prisma.holiday.findMany({ where: { date: { gt: dateOnly(date), lte: dateOnly(today) } } });
    if (date > today || !withinCorrectionTime(date, today, new Set(holidays.map((h) => h.date.toISOString().slice(0, 10)))))
      redirect("/attendance?msg=late");
    const ms = monthDates(date.slice(0, 7));
    const used = await prisma.regularisation.count({
      where: { employeeId: u.id, status: { in: ["PENDING", "APPROVED"] }, date: { gte: dateOnly(ms[0]), lte: dateOnly(ms[ms.length - 1]) } },
    });
    if (used >= REGULARISE_PER_MONTH) redirect("/attendance?msg=limit");
    const reg = await prisma.regularisation.create({ data: { employeeId: u.id, date: dateOnly(date), inTime, outTime, reason } });
    await notifyRequest("punch", reg.id);
    revalidatePath("/attendance");
    redirect(`/attendance?msg=sent&month=${date.slice(0, 7)}#fix`);
  }

  const todayStr = todayIst();
  const shown = (d: { date: Date; status: string }) => liveStatus(d.status, istDateString(d.date) === todayStr);
  const count = (s: string) => days.filter((d) => shown(d) === s).length;
  const lateDays = days.filter((d) => d.lateMinutes > 0).length;
  const permissions = days.filter((d) => d.permissionUsed).length;
  const graces = days.filter((d) => d.graceUsed).length;
  const shift = (await prisma.employee.findUnique({ where: { id: employeeId }, include: { shift: true } }))?.shift;
  const flexi = !!shift?.latestStart;
  const who = viewable.find((e) => e.id === employeeId);

  return (
    <>
      <PageHead title="Attendance" sub={`${fmtMonth(month)}${who && who.id !== user.id ? ` · ${who.name}` : ""}`}>
        <form className="inline" method="get">
          <label>Month<input type="month" name="month" defaultValue={month} /></label>
          {viewable.length > 0 && (
            <label>Employee
              <select name="emp" defaultValue={employeeId}>
                {viewable.map((e) => <option key={e.id} value={e.id}>{e.code} · {e.name}</option>)}
              </select>
            </label>
          )}
          <button type="submit" className="secondary">Show</button>
          {employeeId === user.id && month < thisMonth() && <Link href={`/attendance/report?month=${month}`} className="btn secondary">Monthly report</Link>}
        </form>
      </PageHead>

      <div className="grid" style={{ marginBottom: 18 }}>
        <div className="tile t-good"><div className="stat">{count("PRESENT")}</div><div className="label">Present</div></div>
        <div className="tile t-warn"><div className="stat">{count("HALF_DAY")}</div><div className="label">Half days</div></div>
        <div className="tile t-info"><div className="stat">{count("LEAVE")}</div><div className="label">Leave</div></div>
        <div className="tile t-bad"><div className="stat">{count("ABSENT")}</div><div className="label">Absent</div></div>
        <div className="tile t-warn"><div className="stat">{count("MISSED_PUNCH")}</div><div className="label">Missed punch</div></div>
        <div className="tile"><div className="stat">{lateDays}</div><div className="label">Late days</div></div>
        {flexi && <div className="tile"><div className="stat">{permissions} / {shift!.permissionsPerMonth}</div><div className="label">Permissions used</div></div>}
        {flexi && <div className="tile"><div className="stat">{graces} / {shift!.graceUsesPerMonth}</div><div className="label">Grace used (10 min)</div></div>}
      </div>

      {flexi && (
        <p className="sub">
          {shift!.fixedEnd ? <>Timing: first punch by {shift!.latestStart}, last punch at {shift!.endTime} or later</> : <>Flexi timing: first punch between {shift!.startTime} and {shift!.latestStart}, then {Math.floor(shift!.fullDayMinutes / 60)} h {shift!.fullDayMinutes % 60} min from your first punch</>}
          {shift!.fixedEnd ? "." : ` (a punch before ${shift!.startTime} counts from ${shift!.startTime}).`}
          {shift!.otHalfDayAfter ? ` Punching out after ${shift!.otHalfDayAfter} on a full day adds half a day's pay as overtime.` : ""} Arriving late or leaving early by up to {shift!.permissionMinutes / 60} hours uses one of your {shift!.permissionsPerMonth} monthly permissions.
        </p>
      )}

      <div className="card flush table-wrap">
        <table>
          <thead><tr><th>Date</th><th>Status</th><th>In</th><th>Out</th><th>Worked</th><th>Late</th><th>Overtime</th></tr></thead>
          <tbody>
            {days.map((d) => (
              <tr key={d.id} className={d.status === "WEEKLY_OFF" || d.status === "HOLIDAY" ? "dim" : undefined}>
                <td><b style={{ fontWeight: 600 }}>{fmtDay(d.date)}</b></td>
                <td>
                  <StatusBadge status={shown(d)} extra={d.leaveCode} />
                  {d.visitMinutes > 0 && <span className="badge plain" style={{ marginLeft: 6 }} title="Approved customer visit counted as worked">Customer visit</span>}
                  {d.permissionUsed && <span className="badge plain" style={{ marginLeft: 6 }}>Permission</span>}
                  {d.graceUsed && <span className="badge plain" style={{ marginLeft: 6 }}>Grace</span>}
                  {d.otHalfDay && <span className="badge plain" style={{ marginLeft: 6 }} title="Stayed late: half a day's extra pay">OT ½ day</span>}
                  {phoneDays.has(istDateString(d.date)) && <span className="badge plain" style={{ marginLeft: 6 }} title="Punched from phone at a work site">Phone</span>}
                </td>
                <td>{fmtTime(d.firstIn)}</td><td>{fmtTime(d.lastOut)}</td><td>{fmtHours(d.workedMinutes)}</td>
                <td>{d.lateMinutes ? <span className="error">{d.lateMinutes}m</span> : "–"}</td><td>{fmtHours(d.otMinutes)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {days.length === 0 && <Empty icon="clock">No attendance for this month yet.</Empty>}
      </div>

      <div className="card" id="fix">
        <CardHead icon="refresh" title="Fix a missed or wrong punch" />
        <p className="sub">Forgot to punch, or the time is wrong? Send the correct times for approval within 3 working days. Last month stays open until the 3rd. Up to 3 corrections a month.</p>
        {sp.msg === "sent" && <Alert>Request sent for approval.</Alert>}
        {sp.msg === "late" && <Alert kind="error">Corrections must be sent within 3 working days of the date, or by the 3rd for last month.</Alert>}
        {sp.msg === "limit" && <Alert kind="error">You have used all 3 corrections for that month.</Alert>}
        {sp.msg === "invalid" && <Alert kind="error">Please fill in every field.</Alert>}
        {sp.msg === "locked" && <Alert kind="error">That month is locked for payroll. Please ask HR.</Alert>}
        <form action={regularise} className="fields">
          <label>Date<input type="date" name="date" defaultValue={/^\d{4}-\d{2}-\d{2}$/.test(sp.date ?? "") ? sp.date : undefined} required /></label>
          <label>In time<input type="time" name="inTime" required /></label>
          <label>Out time<input type="time" name="outTime" required /></label>
          <label>Reason<input name="reason" placeholder="e.g. Forgot to punch out" required /></label>
          <button type="submit">Send request</button>
        </form>
      </div>
    </>
  );
}
