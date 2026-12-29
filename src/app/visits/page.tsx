import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/server/auth";
import { prisma } from "@/lib/server/db";
import { isMonthLocked, reprocessFrom } from "@/lib/server/attendance-service";
import { audit } from "@/lib/server/audit";
import { checkVisit, VISIT_DAYS_AHEAD, visitTimeLabel } from "@/lib/domain/customer-visit";
import { addDays, dateOnly, monthDates, todayIst } from "@/lib/domain/time";
import { StatusBadge } from "@/components/StatusBadge";
import { fmtDate, fmtDay, fmtMonth, isMonth, thisMonth } from "@/components/format";
import { Alert, CardHead, Empty, PageHead, Person } from "@/components/ui";

export const dynamic = "force-dynamic";

const MESSAGES: Record<string, { text: string; ok?: boolean }> = {
  sent: { text: "Visit sent to the Director for approval. Once approved, your attendance for that time counts as worked.", ok: true },
  saved: { text: "Visit saved and approved. Attendance for that day has been updated.", ok: true },
  removed: { text: "Visit removed. Attendance for that day has been worked out again.", ok: true },
  invalid: { text: "Please fill in the date, customer and purpose." },
  times: { text: "For part of a day, give a From time earlier than the To time." },
  late: { text: "A past visit must be recorded within 3 working days, or by the 3rd for last month. Please ask HR to enter it." },
  ahead: { text: `Visits can be entered at most ${VISIT_DAYS_AHEAD} days ahead.` },
  locked: { text: "That month is locked for payroll. Please ask HR." },
  leave: { text: "There is already leave on that date. Cancel the leave first if you were on a visit instead." },
  dup: { text: "A whole-day visit is already recorded for that date." },
  employee: { text: "Please choose the employee." },
};

export default async function VisitsPage({ searchParams }: { searchParams: Promise<{ msg?: string; month?: string }> }) {
  const user = await requireUser();
  const isAdmin = user.role === "ADMIN";
  const sp = await searchParams;
  const month = isMonth(sp.month) ? sp.month : thisMonth();
  const today = todayIst();
  const md = monthDates(month);

  const [mine, employees, register] = await Promise.all([
    prisma.customerVisit.findMany({ where: { employeeId: user.id }, orderBy: [{ date: "desc" }, { id: "desc" }], take: 30 }),
    isAdmin ? prisma.employee.findMany({ where: { active: true }, orderBy: { code: "asc" } }) : Promise.resolve([]),
    isAdmin
      ? prisma.customerVisit.findMany({
          where: { date: { gte: dateOnly(md[0]), lte: dateOnly(md[md.length - 1]) }, status: { in: ["PENDING", "APPROVED"] } },
          include: { employee: true },
          orderBy: [{ date: "asc" }, { id: "asc" }],
        })
      : Promise.resolve([]),
  ]);

  async function record(form: FormData) {
    "use server";
    const u = await requireUser();
    const byAdmin = u.role === "ADMIN";
    const employeeId = byAdmin ? Number(form.get("employee")) : u.id;
    if (!employeeId) redirect("/visits?msg=employee");
    const input = {
      date: String(form.get("date") ?? ""),
      fullDay: form.get("span") !== "part",
      from: String(form.get("from") ?? ""),
      to: String(form.get("to") ?? ""),
      customer: String(form.get("customer") ?? "").trim(),
      purpose: String(form.get("purpose") ?? "").trim(),
    };
    const place = String(form.get("place") ?? "").trim();
    const now = todayIst();
    const holidays = await prisma.holiday.findMany({ where: { date: { gte: dateOnly(addDays(now, -14)), lte: dateOnly(now) } } });
    const problem = checkVisit(input, now, { byAdmin, holidays: new Set(holidays.map((h) => fmtDate(h.date))) });
    if (problem) redirect(`/visits?msg=${problem}`);
    if (await isMonthLocked(input.date)) redirect("/visits?msg=locked");

    // A full day of leave and a visit on the same date cannot both be right.
    const leave = await prisma.leaveRequest.count({
      where: { employeeId, status: { in: ["PENDING", "APPROVED"] }, halfDay: null, fromDate: { lte: dateOnly(input.date) }, toDate: { gte: dateOnly(input.date) } },
    });
    if (leave) redirect("/visits?msg=leave");
    const sameDay = await prisma.customerVisit.findMany({ where: { employeeId, date: dateOnly(input.date), status: { in: ["PENDING", "APPROVED"] } } });
    if (sameDay.some((v) => v.fullDay) || (input.fullDay && sameDay.length > 0)) redirect("/visits?msg=dup");

    // HR enters visits on someone's behalf already approved; everyone else's go to the Director.
    const visit = await prisma.customerVisit.create({
      data: {
        employeeId, date: dateOnly(input.date), fullDay: input.fullDay,
        fromTime: input.fullDay ? null : input.from, toTime: input.fullDay ? null : input.to,
        customer: input.customer, place: place || null, purpose: input.purpose,
        ...(byAdmin ? { status: "APPROVED" as const, approverId: u.id, decidedAt: new Date(), enteredById: u.id } : {}),
      },
    });
    await audit(u.id, byAdmin ? "enter-approved" : "request", "CustomerVisit", visit.id);
    if (byAdmin) await reprocessFrom(input.date);
    revalidatePath("/visits");
    redirect(`/visits?msg=${byAdmin ? "saved" : "sent"}&month=${input.date.slice(0, 7)}`);
  }

  async function cancel(form: FormData) {
    "use server";
    const u = await requireUser();
    await prisma.customerVisit.updateMany({ where: { id: Number(form.get("id")), employeeId: u.id, status: "PENDING" }, data: { status: "CANCELLED" } });
    revalidatePath("/visits");
  }

  // HR can take back an approved visit entered by mistake; the day is worked out again.
  async function remove(form: FormData) {
    "use server";
    const u = await requireUser(["ADMIN"]);
    const v = await prisma.customerVisit.findFirst({ where: { id: Number(form.get("id")), status: { in: ["PENDING", "APPROVED"] } } });
    if (!v) return;
    if (await isMonthLocked(fmtDate(v.date))) redirect("/visits?msg=locked");
    await prisma.customerVisit.update({ where: { id: v.id }, data: { status: "CANCELLED" } });
    await audit(u.id, "remove", "CustomerVisit", v.id);
    if (v.status === "APPROVED") await reprocessFrom(fmtDate(v.date));
    revalidatePath("/visits");
    redirect(`/visits?msg=removed&month=${fmtDate(v.date).slice(0, 7)}`);
  }

  const m = sp.msg ? MESSAGES[sp.msg] : undefined;
  const people = new Set(register.map((v) => v.employeeId)).size;
  const days = new Set(register.filter((v) => v.status === "APPROVED").map((v) => `${v.employeeId}:${fmtDate(v.date)}`)).size;

  return (
    <>
      <PageHead
        title="Customer visits"
        sub="Out at a customer instead of the office? Record it here. Once approved, that time counts as worked: no absent, late mark, half day or missed punch, and no leave or permission is used."
      />

      <div className="card">
        <CardHead icon="briefcase" title={isAdmin ? "Enter a customer visit" : "Record a customer visit"} />
        <p className="sub">
          {isAdmin
            ? "Visits you enter here are approved straight away and the day's attendance is updated."
            : "Record it before you go, or within 3 working days after (last month stays open until the 3rd). The Director approves it like a leave request. If you were in the office for part of the day, punch as usual and give only the hours you were out."}
        </p>
        {m && <Alert kind={m.ok ? undefined : "error"}>{m.text}</Alert>}
        <form action={record} className="fields">
          {isAdmin && (
            <label>Employee
              <select name="employee" required defaultValue="">
                <option value="" disabled>Choose…</option>
                {employees.map((e) => <option key={e.id} value={e.id}>{e.code} · {e.name}</option>)}
              </select>
            </label>
          )}
          <label>Date<input type="date" name="date" defaultValue={today} required /></label>
          <label>How long
            <select name="span" defaultValue="full">
              <option value="full">Whole day</option>
              <option value="part">Part of the day</option>
            </select>
          </label>
          <label>From (part day)<input type="time" name="from" /></label>
          <label>To (part day)<input type="time" name="to" /></label>
          <label>Customer<input name="customer" placeholder="e.g. Asian Paints" required /></label>
          <label>Place<input name="place" placeholder="e.g. Bhandup, Mumbai" /></label>
          <label className="full">Purpose<input name="purpose" placeholder="e.g. Order follow-up and payment collection" required /></label>
          <button type="submit">{isAdmin ? "Save visit" : "Send for approval"}</button>
        </form>
      </div>

      {!isAdmin && <div className="card flush table-wrap">
        <CardHead icon="calendar" title="My visits" />
        <table>
          <thead><tr><th>Date</th><th>Time</th><th>Customer</th><th>Purpose</th><th>Status</th><th></th></tr></thead>
          <tbody>
            {mine.map((v) => (
              <tr key={v.id}>
                <td><b style={{ fontWeight: 600 }}>{fmtDay(v.date)}</b></td>
                <td>{visitTimeLabel(v)}</td>
                <td>{v.customer}{v.place && <div className="muted">{v.place}</div>}</td>
                <td className="wrap">{v.purpose}</td>
                <td><StatusBadge status={v.status} /></td>
                <td className="num">{v.status === "PENDING" && (
                  <form action={cancel}><input type="hidden" name="id" value={v.id} /><button className="danger small">Cancel</button></form>
                )}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {mine.length === 0 && <Empty icon="briefcase">You have not recorded any customer visits yet.</Empty>}
      </div>}

      {isAdmin && (
        <div className="card flush table-wrap">
          <CardHead icon="users" title={`All visits · ${fmtMonth(month)}`}>
            <form method="get" className="inline">
              <label>Month<input type="month" name="month" defaultValue={month} /></label>
              <button className="secondary small">Show</button>
            </form>
          </CardHead>
          <p className="sub" style={{ padding: "0 20px" }}>{register.length} visit(s) by {people} employee(s); {days} day(s) regularised.</p>
          <table>
            <thead><tr><th>Employee</th><th>Date</th><th>Time</th><th>Customer</th><th>Purpose</th><th>Status</th><th></th></tr></thead>
            <tbody>
              {register.map((v) => (
                <tr key={v.id}>
                  <td><Person name={v.employee.name} sub={v.employee.code} /></td>
                  <td>{fmtDay(v.date)}</td>
                  <td>{visitTimeLabel(v)}</td>
                  <td>{v.customer}{v.place && <div className="muted">{v.place}</div>}</td>
                  <td className="wrap">{v.purpose}{v.enteredById && <div className="muted">Entered by HR</div>}</td>
                  <td><StatusBadge status={v.status} /></td>
                  <td className="num">
                    <form action={remove}><input type="hidden" name="id" value={v.id} /><button className="danger small">Remove</button></form>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {register.length === 0 && <Empty icon="briefcase">No customer visits in {fmtMonth(month)}.</Empty>}
        </div>
      )}
    </>
  );
}
