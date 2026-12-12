import { revalidatePath } from "next/cache";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { requireUser } from "@/lib/server/auth";
import { prisma } from "@/lib/server/db";
import { audit } from "@/lib/server/audit";
import { processRange } from "@/lib/server/attendance-service";
import { applyLeavePolicy } from "@/lib/server/leave-service";
import { changedFields, planJoinDateChange, previousMonthStart } from "@/lib/domain/employee-edit";
import { dateOnly, istDateString } from "@/lib/domain/time";
import { fmtDate } from "@/components/format";
import { Alert, CardHead, PageHead } from "@/components/ui";
import { Icon } from "@/components/Icon";

export const dynamic = "force-dynamic";

const blankToNull = (v: unknown) => (typeof v === "string" && v.trim() === "" ? null : v);
const optText = z.preprocess(blankToNull, z.string().trim().nullable());
const optId = z.preprocess(blankToNull, z.coerce.number().int().positive().nullable());

const EditEmployee = z.object({
  name: z.string().trim().min(1),
  joinDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  email: z.preprocess(blankToNull, z.string().trim().toLowerCase().email().nullable()),
  phone: optText,
  designation: optText,
  gender: z.preprocess(blankToNull, z.enum(["M", "F"]).nullable()),
  deviceUserId: optText,
  departmentId: optId,
  managerId: optId,
  shiftId: z.coerce.number().int().positive(),
  probationMonths: z.coerce.number().int().min(0).max(12),
});

const LABEL: Record<string, string> = {
  name: "name", joinDate: "joining date", email: "email", phone: "phone", designation: "designation",
  gender: "gender", deviceUserId: "machine number", departmentId: "department", managerId: "reports to",
  shiftId: "shift", probationMonths: "probation",
};

export default async function EditEmployeePage({
  params, searchParams,
}: { params: Promise<{ id: string }>; searchParams: Promise<{ msg?: string }> }) {
  await requireUser(["ADMIN"]);
  const id = Number((await params).id);
  const { msg } = await searchParams;
  if (!Number.isInteger(id) || id <= 0) notFound();
  const [e, shifts, departments, managers] = await Promise.all([
    prisma.employee.findUnique({ where: { id } }),
    prisma.shift.findMany(),
    prisma.department.findMany({ orderBy: { name: "asc" } }),
    prisma.employee.findMany({ where: { active: true, role: { not: "EMPLOYEE" }, id: { not: id } }, orderBy: { name: "asc" } }),
  ]);
  if (!e) notFound();

  async function save(form: FormData) {
    "use server";
    const u = await requireUser(["ADMIN"]);
    const parsed = EditEmployee.safeParse(Object.fromEntries(form));
    if (!parsed.success) redirect(`/admin/employees/${id}?msg=invalid`);
    const before = await prisma.employee.findUniqueOrThrow({ where: { id } });
    const { joinDate, ...rest } = parsed.data;
    const oldJoin = fmtDate(before.joinDate);
    const changes = changedFields({ ...before, joinDate: oldJoin } as Record<string, unknown>, { ...rest, joinDate });
    if (changes.length === 0) redirect(`/admin/employees?msg=edited-none&who=${encodeURIComponent(before.name)}`);

    try {
      await prisma.employee.update({ where: { id }, data: { ...rest, joinDate: dateOnly(joinDate) } });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
        const target = String((err.meta?.target as string[] | string | undefined) ?? "");
        redirect(`/admin/employees/${id}?msg=${target.includes("device") ? "device-taken" : "email-taken"}`);
      }
      throw err;
    }

    const today = istDateString(new Date());
    const plan = planJoinDateChange(oldJoin, joinDate, today);
    let keptLocked = 0;
    if (plan.clearBefore) {
      // Days before the corrected joining date are not this person's working days.
      const locks = new Set((await prisma.attendanceLock.findMany({ select: { month: true } })).map((l) => l.month));
      const rows = await prisma.attendanceDay.findMany({ where: { employeeId: id, date: { lt: dateOnly(plan.clearBefore) } }, select: { id: true, date: true } });
      const open = rows.filter((r) => !locks.has(fmtDate(r.date).slice(0, 7)));
      keptLocked = rows.length - open.length;
      if (open.length) await prisma.attendanceDay.deleteMany({ where: { id: { in: open.map((r) => r.id) } } });
    }
    if (plan.reprocess) await processRange(plan.reprocess.from, plan.reprocess.to);
    // A new machine number: re-read last month's and this month's punches for them.
    if (changes.includes("deviceUserId") && rest.deviceUserId) await processRange(previousMonthStart(today), today);
    // A new shift re-reads this month's days under its rules (locked months are left alone).
    else if (changes.includes("shiftId")) await processRange(`${today.slice(0, 7)}-01`, today);
    // Leave follows the joining date; credit anything that is now due straight away.
    if (plan.direction || changes.includes("probationMonths")) await applyLeavePolicy(today);

    await audit(u.id, "edit", "Employee", id, {
      changed: changes.map(String),
      ...(plan.direction ? { joinDate: { from: oldJoin, to: joinDate } } : {}),
      ...(changes.includes("name") ? { name: { from: before.name, to: rest.name } } : {}),
    });
    revalidatePath("/admin/employees");
    const q = new URLSearchParams({
      msg: "edited", who: rest.name, what: changes.map((c) => LABEL[String(c)] ?? String(c)).join(", "),
      ...(plan.direction ? { doj: plan.direction } : {}),
      ...(keptLocked ? { locked: "1" } : {}),
      ...(changes.includes("name") && before.loginName ? { login: before.loginName } : {}),
    });
    redirect(`/admin/employees?${q}`);
  }

  return (
    <>
      <PageHead title={`Edit ${e.name}`} sub={`Employee code ${e.code}${e.loginName ? ` · signs in as ${e.loginName}` : ""}`}>
        <a href="/admin/employees" className="btn secondary">Back to list</a>
      </PageHead>

      <div className="card">
        <CardHead icon="users" title="Employee details" />
        <p className="sub">Correct a spelling, the joining date or contact details, then press Save. Only what you change is updated.</p>
        {msg === "invalid" && <Alert kind="error">Please check the fields: the name and joining date are needed, the email must be a real address, and probation is 0 to 12 months.</Alert>}
        {msg === "email-taken" && <Alert kind="error">Another employee already has that email address.</Alert>}
        {msg === "device-taken" && <Alert kind="error">That machine number already belongs to another employee.</Alert>}
        <form action={save} className="fields">
          <label className="full">Full name<input name="name" defaultValue={e.name} required autoComplete="off" /></label>
          <label>Joining date<input name="joinDate" type="date" defaultValue={fmtDate(e.joinDate)} required /></label>
          <label>Designation<input name="designation" defaultValue={e.designation ?? ""} placeholder="Optional" /></label>
          <label>Phone<input name="phone" type="tel" defaultValue={e.phone ?? ""} placeholder="Optional" /></label>
          <label>Email<input name="email" type="email" defaultValue={e.email ?? ""} placeholder="Optional" /></label>
          <label>Gender<select name="gender" defaultValue={e.gender ?? ""}><option value="">–</option><option value="M">Male</option><option value="F">Female</option></select></label>
          <label>Department<select name="departmentId" defaultValue={e.departmentId ?? ""}><option value="">–</option>{departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
          <label>Reports to<select name="managerId" defaultValue={e.managerId ?? ""}><option value="">–</option>{managers.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></label>
          <label>Shift<select name="shiftId" defaultValue={e.shiftId}>{shifts.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.startTime}–{s.endTime})</option>)}</select></label>
          <label>Probation (months)<input name="probationMonths" type="number" min={0} max={12} defaultValue={e.probationMonths} required /></label>
          <label>Number on fingerprint machine<input name="deviceUserId" defaultValue={e.deviceUserId ?? ""} placeholder="e.g. 12" inputMode="numeric" /></label>
          <div className="full form-note">
            <Icon name="alert" />
            <span>
              Changing the <strong>joining date</strong> also moves the probation end date and the leave the person earns from then on.
              Attendance before the new date is cleared (or filled in, if the date moves earlier) for months that are not locked.
              Changing the <strong>name</strong> does not change the login name; change that on the Employees page if needed.
            </span>
          </div>
          <div className="full form-actions">
            <button type="submit"><Icon name="check" />Save changes</button>
            <a href="/admin/employees" className="btn secondary">Cancel</a>
          </div>
        </form>
      </div>
    </>
  );
}
