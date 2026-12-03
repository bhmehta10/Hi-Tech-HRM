import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/server/auth";
import { prisma } from "@/lib/server/db";
import { leaveBalances, limitedDaysByMonth } from "@/lib/server/leave-service";
import { chargeableLeaveDates } from "@/lib/domain/leave";
import {
  CODES, MONTHLY_LIMITED, SLCL_MAX_STRETCH, compOffDays, isConfirmed, leaveYearStartMonth, meetsNotice, monthlyAllowance,
} from "@/lib/domain/leave-policy";
import { dateOnly, todayIst } from "@/lib/domain/time";
import { StatusBadge } from "@/components/StatusBadge";
import { fmtDate, fmtDay } from "@/components/format";
import { notifyRequest } from "@/lib/server/notify";
import { Alert, CardHead, Empty, PageHead } from "@/components/ui";

export const dynamic = "force-dynamic";

const MESSAGES: Record<string, string> = {
  sent: "Leave request sent to the Director for approval.",
  invalid: "Please check the dates and reason.",
  balance: "Not enough leave balance for that type.",
  zero: "Those dates are all Sundays or holidays.",
  overlap: "You already have leave on some of those dates.",
  halfday: "A half day must be a single date.",
  stretch: `Sick/casual leave can be at most ${SLCL_MAX_STRETCH} days at a stretch. Use paid leave for longer.`,
  probation: "During probation, apply for probation leave (or leave without pay).",
  confirmed: "Probation leave is only for the probation period.",
  "co-sent": "Comp-off claim sent for approval.",
  "co-invalid": "There is no work recorded on that date, or it is not a Sunday or holiday.",
  "co-short": "Less than 4 h 15 min was worked that day, so it does not earn comp-off.",
  "co-dup": "You have already claimed comp-off for that date.",
};

const HALF_LABEL: Record<string, string> = { FIRST: "First half", SECOND: "Second half" };
const FLAG_LABEL: Record<string, string> = { "over-limit": "Over monthly limit", "short-notice": "Short notice" };

export default async function LeavePage({ searchParams }: { searchParams: Promise<{ msg?: string }> }) {
  const user = await requireUser();
  const { msg } = await searchParams;
  const today = todayIst();
  const month = today.slice(0, 7);
  const [balances, requests, claims, me] = await Promise.all([
    leaveBalances(user.id),
    prisma.leaveRequest.findMany({ where: { employeeId: user.id }, include: { leaveType: true }, orderBy: { createdAt: "desc" }, take: 30 }),
    prisma.compOffClaim.findMany({ where: { employeeId: user.id }, orderBy: { date: "desc" }, take: 10 }),
    prisma.employee.findUniqueOrThrow({ where: { id: user.id }, include: { shift: true } }),
  ]);
  const chargeable = async (from: string, to: string) => {
    const hol = await prisma.holiday.findMany({ where: { date: { gte: dateOnly(from), lte: dateOnly(to) } } });
    return (f: string, t: string) => chargeableLeaveDates(f, t, me.shift.weeklyOffs, new Set(hol.map((h) => fmtDate(h.date))));
  };
  const usedByMonth = await limitedDaysByMonth(user.id, today, await chargeable(`${today.slice(0, 4)}-01-01`, `${Number(today.slice(0, 4)) + 1}-12-31`));
  const yearUsed = Object.entries(usedByMonth).filter(([m]) => m <= month && m >= leaveYearStartMonth(today)).reduce((a, [, v]) => a + v, 0);
  // Confirmed staff no longer see probation leave; people on probation don't see PL or sick/casual leave yet.
  const confirmedNow = isConfirmed({ joinDate: fmtDate(me.joinDate), probationMonths: me.probationMonths }, today);
  const applicable = balances.filter((b) =>
    confirmedNow ? b.code !== CODES.probation : b.code !== CODES.pl && b.code !== CODES.slcl);
  const allowance = monthlyAllowance(month, fmtDate(me.joinDate), yearUsed);

  async function apply(form: FormData) {
    "use server";
    const u = await requireUser();
    const from = String(form.get("from"));
    const half = String(form.get("half") ?? "");
    const to = half ? from : String(form.get("to") || from);
    const typeId = Number(form.get("type"));
    const reason = String(form.get("reason") ?? "").trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || to < from || !reason) redirect("/leave?msg=invalid");
    if (half && !HALF_LABEL[half]) redirect("/leave?msg=invalid");
    const now = todayIst();
    const [emp, type] = await Promise.all([
      prisma.employee.findUniqueOrThrow({ where: { id: u.id }, include: { shift: true } }),
      prisma.leaveType.findFirst({ where: { id: typeId, active: true } }),
    ]);
    if (!type) redirect("/leave?msg=invalid");
    const holidays = await prisma.holiday.findMany({ where: { date: { gte: dateOnly(`${leaveYearStartMonth(from < now ? from : now)}-01`), lte: dateOnly(`${Number(to.slice(0, 4)) + 1}-12-31`) } } });
    const holSet = new Set(holidays.map((h) => fmtDate(h.date)));
    const count = (f: string, t: string) => chargeableLeaveDates(f, t, emp.shift.weeklyOffs, holSet);
    const dates = count(from, to);
    if (dates.length === 0) redirect("/leave?msg=zero");
    const days = half ? 0.5 : dates.length;

    // Probation leave only during probation; PL and SL/CL only after confirmation.
    const confirmed = isConfirmed({ joinDate: fmtDate(emp.joinDate), probationMonths: emp.probationMonths }, from);
    if (type.code === CODES.probation && confirmed) redirect("/leave?msg=confirmed");
    if ((type.code === CODES.pl || type.code === CODES.slcl) && !confirmed) redirect("/leave?msg=probation");
    if (type.code === CODES.slcl && days > SLCL_MAX_STRETCH) redirect("/leave?msg=stretch");

    const overlap = await prisma.leaveRequest.count({
      where: { employeeId: u.id, status: { in: ["PENDING", "APPROVED"] }, fromDate: { lte: dateOnly(to) }, toDate: { gte: dateOnly(from) } },
    });
    if (overlap) redirect("/leave?msg=overlap");
    const bal = (await leaveBalances(u.id)).find((b) => b.id === type.id);
    if (bal?.tracked && bal.balance < days) redirect("/leave?msg=balance");

    // Warnings for the Director: over the 2-day monthly limit, or short notice for planned leave.
    const flags: string[] = [];
    if (MONTHLY_LIMITED.has(type.code)) {
      const used = await limitedDaysByMonth(u.id, from, count);
      const mine: Record<string, number> = {};
      for (const d of dates) mine[d.slice(0, 7)] = (mine[d.slice(0, 7)] ?? 0) + (half ? 0.5 : 1);
      for (const m of Object.keys(mine).sort()) {
        const yearStart = leaveYearStartMonth(`${m}-01`);
        const inYear = (k: string) => k >= yearStart && k <= m;
        const soFar =
          Object.entries(used).filter(([k]) => inYear(k)).reduce((a, [, v]) => a + v, 0) +
          Object.entries(mine).filter(([k]) => inYear(k) && k < m).reduce((a, [, v]) => a + v, 0);
        if (monthlyAllowance(m, fmtDate(emp.joinDate), soFar) < mine[m]) flags.push("over-limit");
      }
    }
    if (type.code !== CODES.slcl && type.code !== CODES.maternity && from >= now && !meetsNotice(days, now, from, holSet)) flags.push("short-notice");

    const created = await prisma.leaveRequest.create({
      data: {
        employeeId: u.id, leaveTypeId: type.id, fromDate: dateOnly(from), toDate: dateOnly(to), days,
        halfDay: half || null, flags: [...new Set(flags)], reason,
      },
    });
    await notifyRequest("leave", created.id);
    revalidatePath("/leave");
    redirect("/leave?msg=sent");
  }

  async function cancel(form: FormData) {
    "use server";
    const u = await requireUser();
    await prisma.leaveRequest.updateMany({ where: { id: Number(form.get("id")), employeeId: u.id, status: "PENDING" }, data: { status: "CANCELLED" } });
    revalidatePath("/leave");
  }

  async function claimCompOff(form: FormData) {
    "use server";
    const u = await requireUser();
    const date = String(form.get("date"));
    const reason = String(form.get("reason") ?? "").trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !reason) redirect("/leave?msg=invalid");
    const day = await prisma.attendanceDay.findUnique({
      where: { employeeId_date: { employeeId: u.id, date: dateOnly(date) } }, include: { employee: { include: { shift: true } } },
    });
    if (!day || (day.status !== "WEEKLY_OFF" && day.status !== "HOLIDAY") || day.workedMinutes === 0) redirect("/leave?msg=co-invalid");
    const days = compOffDays(day.workedMinutes, day.employee.shift.halfDayMinutes, day.employee.shift.fullDayMinutes - day.employee.shift.permissionMinutes);
    if (days === 0) redirect("/leave?msg=co-short");
    if (await prisma.compOffClaim.findUnique({ where: { employeeId_date: { employeeId: u.id, date: dateOnly(date) } } })) redirect("/leave?msg=co-dup");
    const claim = await prisma.compOffClaim.create({ data: { employeeId: u.id, date: dateOnly(date), days, reason } });
    await notifyRequest("compoff", claim.id);
    revalidatePath("/leave");
    redirect("/leave?msg=co-sent");
  }

  const tracked = balances.filter((b) => b.tracked && (applicable.includes(b) || b.balance !== 0));
  const ok = msg === "sent" || msg === "co-sent";

  return (
    <>
      <PageHead title="Leave" sub="Check your balance, apply, and track your requests." />

      <div className="grid" style={{ marginBottom: 18 }}>
        {tracked.map((b) => (
          <div key={b.id} className="tile t-accent"><div className="stat">{String(b.balance)}</div><div className="label">{b.name}</div></div>
        ))}
        <div className="tile t-info"><div className="stat">{allowance}</div><div className="label">Days you can take this month</div></div>
      </div>

      <div className="card">
        <CardHead icon="plus" title="Apply for leave" />
        <p className="sub">
          Up to 2 leave days a month, plus days not used in earlier months of the leave year (April to March).
          Sick/casual leave: call the Director before 10:30 AM (11:45 AM for Accounts) and apply within 2 working days.
          Planned leave needs 3 working days&apos; notice (7 days for 3 to 5 days, 15 days for longer).
        </p>
        {msg && MESSAGES[msg] && <Alert kind={ok ? undefined : "error"}>{MESSAGES[msg]}</Alert>}
        <form action={apply} className="fields">
          <label>Leave type
            <select name="type">{applicable.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select>
          </label>
          <label>From<input type="date" name="from" required /></label>
          <label>To<input type="date" name="to" /></label>
          <label>Half day
            <select name="half" defaultValue="">
              <option value="">No, full days</option>
              <option value="FIRST">First half (single date)</option>
              <option value="SECOND">Second half (single date)</option>
            </select>
          </label>
          <label>Reason<input name="reason" placeholder="e.g. Family function" required /></label>
          <button type="submit">Send for approval</button>
        </form>
      </div>

      <div className="card flush table-wrap">
        <CardHead icon="calendar" title="My requests" />
        <table>
          <thead><tr><th>Type</th><th>From</th><th>To</th><th>Days</th><th>Status</th><th></th></tr></thead>
          <tbody>
            {requests.map((r) => (
              <tr key={r.id}>
                <td>
                  <b style={{ fontWeight: 600 }}>{r.leaveType.name}</b>
                  {r.halfDay && <div className="muted">{HALF_LABEL[r.halfDay]}</div>}
                  {r.flags.map((f) => <span key={f} className="badge plain" style={{ marginLeft: 6 }}>{FLAG_LABEL[f] ?? f}</span>)}
                </td>
                <td>{fmtDay(r.fromDate)}</td><td>{fmtDay(r.toDate)}</td><td>{String(r.days)}</td>
                <td><StatusBadge status={r.status} /></td>
                <td className="num">{r.status === "PENDING" && (
                  <form action={cancel}><input type="hidden" name="id" value={r.id} /><button className="danger small">Cancel</button></form>
                )}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {requests.length === 0 && <Empty icon="calendar">You have not applied for any leave yet.</Empty>}
      </div>

      <div className="card">
        <CardHead icon="sun" title="Claim comp-off" />
        <p className="sub">
          Worked on a Sunday or holiday at the Director&apos;s request? Claim comp-off: 4 h 15 min earns half a day,
          6 h 30 min a full day. It must be used within 60 days.
        </p>
        <form action={claimCompOff} className="fields">
          <label>Date worked<input type="date" name="date" required /></label>
          <label>Work done<input name="reason" placeholder="e.g. Stock audit" required /></label>
          <button type="submit" className="secondary">Claim comp-off</button>
        </form>
        {claims.length > 0 && (
          <div className="list" style={{ marginTop: 16 }}>
            {claims.map((c) => (
              <div key={c.id}>
                <b style={{ fontWeight: 600, minWidth: 110 }}>{fmtDay(c.date)}</b>
                <span>{String(c.days)} day · {c.reason}</span>
                <span className="spacer" />
                <StatusBadge status={c.status} />
              </div>
            ))}
          </div>
        )}
      </div>
    </>
  );
}
