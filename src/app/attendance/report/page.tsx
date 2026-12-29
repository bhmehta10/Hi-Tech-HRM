import Link from "next/link";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/server/auth";
import { confirmReport, monthlyReport, myAnswer } from "@/lib/server/attendance-report";
import { isMonthLocked } from "@/lib/server/attendance-service";
import { correctionDeadline } from "@/lib/domain/attendance-report";
import { addMonthKey, REGULARISE_PER_MONTH } from "@/lib/domain/leave-policy";
import { monthDates, todayIst } from "@/lib/domain/time";
import { StatusBadge } from "@/components/StatusBadge";
import { fmtDay, fmtMonth, fmtTime, isMonth } from "@/components/format";
import { Alert, CardHead, Empty, PageHead } from "@/components/ui";

export const dynamic = "force-dynamic";

/** Each person's own report. HR sees other people's days on the Attendance page. */
export default async function AttendanceReportPage({ searchParams }: { searchParams: Promise<{ month?: string; msg?: string }> }) {
  const user = await requireUser();
  const sp = await searchParams;
  const today = todayIst();
  const last = addMonthKey(today.slice(0, 7), -1);
  const month = isMonth(sp.month) && sp.month <= last ? sp.month : last;
  const [{ rows, issues, summary: s }, { answer, canAnswer }, locked] = await Promise.all([
    monthlyReport(user.id, month), myAnswer(user.id, month, today), isMonthLocked(month),
  ]);
  const deadline = fmtDay(correctionDeadline(month));

  async function confirm(form: FormData) {
    "use server";
    const u = await requireUser();
    const m = String(form.get("month"));
    if (!isMonth(m)) redirect("/attendance/report");
    const ok = await confirmReport(u.id, m, todayIst());
    revalidatePath("/attendance/report");
    redirect(`/attendance/report?month=${m}&msg=${ok ? "confirmed" : "closed"}`);
  }

  return (
    <>
      <PageHead title="My attendance report" sub={fmtMonth(month)}>
        <Link href={`/attendance?month=${month}`} className="btn secondary">Day by day</Link>
      </PageHead>

      {sp.msg === "confirmed" && <Alert>Thank you. HR can see that your {fmtMonth(month)} attendance is right.</Alert>}
      {sp.msg === "closed" && <Alert kind="error">{fmtMonth(month)} is closed. Please ask HR.</Alert>}

      {rows.length === 0 ? <div className="card"><Empty icon="clock">No attendance recorded for {fmtMonth(month)}.</Empty></div> : (
        <>
          <div className="grid" style={{ marginBottom: 18 }}>
            <div className="tile t-accent"><div className="stat">{s.paidDays} / {monthDates(month).length}</div><div className="label">Paid days so far</div></div>
            <div className="tile t-good"><div className="stat">{s.present}</div><div className="label">Present</div></div>
            <div className="tile t-info"><div className="stat">{s.paidLeave + s.unpaidLeave}</div><div className="label">Leave</div></div>
            <div className="tile t-bad"><div className="stat">{s.absent}</div><div className="label">Absent</div></div>
            <div className="tile t-warn"><div className="stat">{s.missedPunch}</div><div className="label">Missed punch</div></div>
            <div className="tile t-warn"><div className="stat">{s.halfDays}</div><div className="label">Half days</div></div>
            <div className="tile"><div className="stat">{s.lateCount}</div><div className="label">Late days</div></div>
          </div>

          <div className="card">
            <CardHead icon={issues.length ? "alert" : "check"} title={issues.length ? `Please look at ${issues.length} day${issues.length === 1 ? "" : "s"}` : "Nothing to look at"} />
            <p className="sub">
              {issues.length === 0 ? "No missed punches, late marks, half days or absences this month." : canAnswer ? `If a day is wrong, send the correction by ${deadline}. Up to ${REGULARISE_PER_MONTH} punch corrections a month.` : "These days stood out this month."}
            </p>
            {issues.length > 0 && (
              <ul className="checklist">
                {issues.map((d) => (
                  <li key={d.day} className="todo report-day">
                    <div>
                      <b>{fmtDay(d.day)}</b> <StatusBadge status={d.status} extra={d.leaveCode} />
                      <div className="muted">{d.issue}{d.firstIn && ` · in ${fmtTime(d.firstIn)}, out ${fmtTime(d.lastOut)}`}</div>
                    </div>
                    <span className="spacer" />
                    {d.waiting ? <span className="badge s-PENDING">Waiting for approval</span> : canAnswer && (
                      <span className="row">
                        <Link className="btn small secondary" href={`/attendance?month=${month}&date=${d.day}#fix`}>Correct times</Link>
                        {d.status === "ABSENT" && <Link className="btn small secondary" href="/leave">Apply for leave</Link>}
                        {d.status !== "PRESENT" && <Link className="btn small secondary" href="/visits">Customer visit</Link>}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="card">
            <CardHead icon="check" title="Is it right?" />
            {answer === "confirmed" ? <p className="sub">You said this month is right.</p>
              : answer === "correction" ? <p className="sub">You sent a correction for this month. Its result shows on the Attendance page.</p>
              : canAnswer ? <p className="sub">Press this when everything above is right, so HR knows you have checked.</p>
              : <p className="sub">{locked ? "This month is locked for payroll. Please ask HR if something is wrong." : `Corrections closed on ${deadline}. Please ask HR if something is wrong.`}</p>}
            {canAnswer && answer !== "confirmed" && (
              <form action={confirm}><input type="hidden" name="month" value={month} /><button>My attendance is right</button></form>
            )}
          </div>
        </>
      )}
    </>
  );
}
