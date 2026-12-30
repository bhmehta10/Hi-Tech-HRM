import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { hashPassword, requireUser } from "@/lib/server/auth";
import { prisma } from "@/lib/server/db";
import { audit } from "@/lib/server/audit";
import { ensureLoginNames } from "@/lib/server/login-names";
import { clearTries, LOCK_MINUTES } from "@/lib/server/sign-in-limit";
import { normaliseLoginName } from "@/lib/domain/login-name";
import { addDays, dateOnly, istDateString } from "@/lib/domain/time";
import { parseEmployeeList } from "@/lib/domain/employee-import";
import { processRange, reprocessFrom } from "@/lib/server/attendance-service";
import { fmtDayYear } from "@/components/format";
import { Alert, CardHead, PageHead, Person } from "@/components/ui";
import { Icon } from "@/components/Icon";

const ROLE_LABEL = { ADMIN: "HR admin", MANAGER: "Manager", EMPLOYEE: "Employee" } as const;

export const dynamic = "force-dynamic";

const optionalId = z.preprocess((v) => (v === "" || v === undefined ? undefined : v), z.coerce.number().int().positive().optional());

const NewEmployee = z.object({
  code: z.string().trim().min(1),
  name: z.string().trim().min(1),
  email: z.string().trim().toLowerCase().email().optional().or(z.literal("").transform(() => undefined)),
  phone: z.string().trim().optional(),
  role: z.enum(["ADMIN", "MANAGER", "EMPLOYEE"]),
  joinDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  deviceUserId: z.string().trim().optional().transform((v) => v || undefined),
  shiftId: z.coerce.number().int(),
  // "–" (no department / no manager) arrives as "". Coercing that gives 0, a row that doesn't
  // exist, and the save failed with a server error. Blank means none.
  departmentId: optionalId,
  managerId: optionalId,
  password: z.string().min(8),
});

export default async function EmployeesPage({ searchParams }: {
  searchParams: Promise<{ msg?: string; who?: string; what?: string; doj?: string; locked?: string; login?: string }>;
}) {
  await requireUser(["ADMIN"]);
  const { msg, who, what, doj, locked, login } = await searchParams;
  await ensureLoginNames();
  const [employees, shifts, departments] = await Promise.all([
    prisma.employee.findMany({ include: { shift: true, department: true, manager: true }, orderBy: { code: "asc" } }),
    prisma.shift.findMany(),
    prisma.department.findMany({ orderBy: { name: "asc" } }),
  ]);

  async function addEmployee(form: FormData) {
    "use server";
    const u = await requireUser(["ADMIN"]);
    const parsed = NewEmployee.safeParse(Object.fromEntries(form));
    if (!parsed.success) redirect("/admin/employees?msg=invalid");
    const { password, joinDate, ...rest } = parsed.data;
    try {
      const e = await prisma.employee.create({
        data: { ...rest, joinDate: dateOnly(joinDate), passwordHash: await hashPassword(password), mustChangePassword: true },
      });
      await audit(u.id, "create", "Employee", e.id);
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") redirect("/admin/employees?msg=duplicate");
      throw err;
    }
    revalidatePath("/admin/employees");
    redirect("/admin/employees?msg=added");
  }

  async function importEmployees(form: FormData) {
    "use server";
    const u = await requireUser(["ADMIN"]);
    const file = form.get("file");
    const password = String(form.get("password") ?? "");
    if (!(file instanceof File) || file.size === 0 || password.length < 8) redirect("/admin/employees?msg=import-invalid");
    const { employees: rows, rejected } = parseEmployeeList(await file.text());
    if (rows.length === 0) redirect("/admin/employees?msg=import-empty");

    const replace = form.get("replace") === "on";
    const [shift, depts] = await Promise.all([
      prisma.shift.findFirst({ where: { name: "Flexi" } }).then((s) => s ?? prisma.shift.findFirstOrThrow({ orderBy: { id: "asc" } })),
      prisma.department.findMany(),
    ]);
    const fileCodes = new Set(rows.map((r) => r.code.toLowerCase()));

    // Replace mode: everyone not in the file (except HR admins and you) is switched off and
    // releases their machine number, so the file becomes the new list. Nothing is erased:
    // past attendance and leave stay, and anyone can be switched back on from this page.
    let removed = 0;
    if (replace) {
      const others = await prisma.employee.findMany({ where: { role: { not: "ADMIN" }, id: { not: u.id } }, select: { id: true, code: true, active: true, deviceUserId: true } });
      for (const e of others) {
        if (fileCodes.has(e.code.toLowerCase())) continue;
        if (e.active || e.deviceUserId) {
          await prisma.employee.update({ where: { id: e.id }, data: { active: false, deviceUserId: null } });
          removed++;
        }
      }
    }

    const existing = await prisma.employee.findMany({ select: { id: true, code: true, deviceUserId: true, email: true } });
    const byCode = new Map(existing.map((e) => [e.code.toLowerCase(), e]));
    const deviceOwner = new Map(existing.filter((e) => e.deviceUserId).map((e) => [e.deviceUserId as string, e.id]));
    const emails = new Set(existing.map((e) => e.email).filter(Boolean));
    const deptIds = new Map(depts.map((d) => [d.name.toLowerCase(), d.id]));
    const passwordHash = await hashPassword(password);
    const defaultJoin = `${new Date().getFullYear()}-01-01`;

    let added = 0, updated = 0;
    for (const r of rows) {
      const current = byCode.get(r.code.toLowerCase());
      const owner = deviceOwner.get(r.deviceUserId);
      if (owner !== undefined && owner !== current?.id) continue; // machine number belongs to someone else
      if (current && !replace) continue; // without replace, people already here are left alone
      let departmentId: number | undefined;
      if (r.department) {
        departmentId = deptIds.get(r.department.toLowerCase());
        if (!departmentId) {
          departmentId = (await prisma.department.create({ data: { name: r.department } })).id;
          deptIds.set(r.department.toLowerCase(), departmentId);
        }
      }
      const email = r.email && !emails.has(r.email) ? r.email : undefined;
      if (current) {
        await prisma.employee.update({
          where: { id: current.id },
          data: {
            name: r.name, deviceUserId: r.deviceUserId, active: r.active,
            ...(r.phone ? { phone: r.phone } : {}), ...(email ? { email } : {}),
            ...(departmentId ? { departmentId } : {}), ...(r.joinDate ? { joinDate: dateOnly(r.joinDate) } : {}),
          },
        });
        updated++;
      } else {
        const e = await prisma.employee.create({
          data: {
            code: r.code, name: r.name, deviceUserId: r.deviceUserId, phone: r.phone, email, departmentId,
            joinDate: dateOnly(r.joinDate ?? defaultJoin), shiftId: shift.id, passwordHash, mustChangePassword: true, active: r.active,
          },
        });
        byCode.set(r.code.toLowerCase(), { id: e.id, code: e.code, deviceUserId: e.deviceUserId, email: e.email });
        added++;
      }
      deviceOwner.set(r.deviceUserId, byCode.get(r.code.toLowerCase())!.id);
      if (email) emails.add(email);
    }
    await audit(u.id, "import", "Employee", undefined, { received: rows.length, added, updated, removed, replace, rejected: rejected.length });
    // Punches that arrived before these people existed now count towards their attendance.
    const today = istDateString(new Date());
    if (added + updated + removed > 0) await processRange(addDays(today, -31), today);
    revalidatePath("/admin/employees");
    redirect(`/admin/employees?msg=imported-${added}-${rows.length - added - updated + rejected.length}-${updated}-${removed}`);
  }

  async function updateLogin(form: FormData) {
    "use server";
    const u = await requireUser(["ADMIN"]);
    const id = Number(form.get("id"));
    const typedName = String(form.get("loginName") ?? "").trim();
    const loginName = typedName ? normaliseLoginName(typedName) : "";
    const password = String(form.get("password") ?? "");
    const roleIn = String(form.get("role") ?? "");
    const role = roleIn === "ADMIN" || roleIn === "MANAGER" || roleIn === "EMPLOYEE" ? roleIn : undefined;
    if (!id || (!loginName && !password && !role) || (typedName && !loginName) || (password && password.length < 8)) redirect("/admin/employees?msg=login-invalid#login");
    // You can't change your own role, so the company can never be left without an HR admin by accident.
    if (role && id === u.id) redirect("/admin/employees?msg=role-self#login");
    if (loginName && (await prisma.employee.findFirst({ where: { loginName, id: { not: id } } }))) redirect("/admin/employees?msg=login-taken#login");
    const emp = await prisma.employee.update({
      where: { id },
      data: {
        ...(loginName ? { loginName } : {}),
        ...(role ? { role } : {}),
        ...(password ? { passwordHash: await hashPassword(password), mustChangePassword: id !== u.id } : {}),
      },
    });
    await audit(u.id, password ? "reset-password" : "update-login", "Employee", id, loginName || role ? { ...(loginName ? { loginName } : {}), ...(role ? { role } : {}) } : undefined);
    revalidatePath("/admin/employees");
    if (password) await clearTries(id); // a new password also unlocks the login
    redirect(`/admin/employees?msg=login-saved&who=${encodeURIComponent(`${emp.name} (${emp.loginName})`)}#login`);
  }

  async function unlock(form: FormData) {
    "use server";
    const u = await requireUser(["ADMIN"]);
    const id = Number(form.get("id"));
    const e = await prisma.employee.findUniqueOrThrow({ where: { id } });
    await clearTries(id);
    await audit(u.id, "unlock-login", "Employee", id);
    revalidatePath("/admin/employees");
    redirect(`/admin/employees?msg=unlocked&who=${encodeURIComponent(e.name)}`);
  }

  async function toggleActive(form: FormData) {
    "use server";
    const u = await requireUser(["ADMIN"]);
    const id = Number(form.get("id"));
    const e = await prisma.employee.findUniqueOrThrow({ where: { id } });
    if (e.id === u.id) return;
    await prisma.employee.update({ where: { id }, data: { active: !e.active } });
    await audit(u.id, e.active ? "deactivate" : "activate", "Employee", id);
    revalidatePath("/admin/employees");
  }

  async function updateTerms(form: FormData) {
    "use server";
    const u = await requireUser(["ADMIN"]);
    const id = Number(form.get("id"));
    // Blank shift, department, probation or email = keep as it is.
    const data: { shiftId?: number; departmentId?: number; probationMonths?: number; email?: string } = {};
    if (form.get("shiftId")) data.shiftId = Number(form.get("shiftId"));
    if (form.get("departmentId")) data.departmentId = Number(form.get("departmentId"));
    if (form.get("probationMonths")) {
      const p = Number(form.get("probationMonths"));
      if (!Number.isInteger(p) || p < 0 || p > 12) redirect("/admin/employees?msg=invalid");
      data.probationMonths = p;
    }
    const email = String(form.get("email") ?? "").trim().toLowerCase();
    if (email) {
      if (!z.string().email().safeParse(email).success) redirect("/admin/employees?msg=bad-email#terms");
      if (await prisma.employee.findFirst({ where: { email, id: { not: id } } })) redirect("/admin/employees?msg=email-taken#terms");
      data.email = email;
    }
    if (!id || Object.keys(data).length === 0) redirect("/admin/employees?msg=invalid");
    await prisma.employee.update({ where: { id }, data });
    // A new shift re-reads this month's days under its rules (locked months are left alone).
    if (data.shiftId) await reprocessFrom(`${istDateString(new Date()).slice(0, 7)}-01`);
    await audit(u.id, "update", "Employee", id, data);
    revalidatePath("/admin/employees");
    redirect("/admin/employees?msg=updated#terms");
  }

  const now = new Date();
  const isLocked = (e: { active: boolean; lockedUntil: Date | null }) => e.active && e.lockedUntil !== null && e.lockedUntil > now;

  return (
    <>
      <PageHead title="Employees" sub={`${employees.filter((e) => e.active).length} active · ${employees.length} in total`}>
        <a href="#add" className="btn"><Icon name="plus" />Add employee</a>
      </PageHead>

      {msg === "edited" && (
        <Alert>
          Saved {who}: {what} updated.
          {doj === "later" && " Attendance before the new joining date was cleared, and leave from now on follows the new date. Leave already given was kept; if it was too much, reduce it under Setup → Leave balance adjustment."}
          {doj === "earlier" && " Leave now due was added, and recent attendance was filled in from the machine. Leave for months already passed is not back-dated; add it under Setup → Leave balance adjustment if needed."}
          {locked === "1" && " Locked months were left as they are."}
          {login && ` Their login name is still "${login}"; change it under Login name and password below if needed.`}
        </Alert>
      )}
      {msg === "unlocked" && <Alert>{who} can sign in again.</Alert>}
      {msg === "edited-none" && <Alert kind="info">Nothing was changed for {who}.</Alert>}

      <p className="sub">To correct someone&apos;s name, joining date or other details, press <strong>Edit</strong> on their row.</p>

      <div className="card flush table-wrap">
        <table>
          <thead><tr><th>Employee</th><th>Role</th><th>Department</th><th>Shift</th><th>Reports to</th><th>Device ID</th><th>Joined</th><th></th></tr></thead>
          <tbody>
            {[...employees]
              .sort((a, b) => Number(b.active) - Number(a.active) || a.code.localeCompare(b.code, undefined, { numeric: true }))
              .map((e) => (
              <tr key={e.id} className={e.active ? undefined : "off"}>
                <td><a href={`/admin/employees/${e.id}`} className="plain-link"><Person name={e.name} sub={`${e.code}${e.loginName ? ` · login: ${e.loginName}` : ""}`} /></a></td>
                <td><span className={`badge plain r-${e.role}`}>{ROLE_LABEL[e.role]}</span>{e.active && e.mustChangePassword && <> <span className="badge s-MISSED_PUNCH" title="Has not chosen their own password yet">Not signed in yet</span></>}{isLocked(e) && (
                  <form action={unlock} style={{ display: "flex", gap: 6, alignItems: "center", marginTop: 6 }}>
                    <input type="hidden" name="id" value={e.id} />
                    <span className="badge s-ABSENT" title={`Too many wrong passwords. Opens by itself after ${LOCK_MINUTES} minutes.`}>Login locked</span>
                    <button className="small secondary">Unlock</button>
                  </form>
                )}</td>
                <td>{e.department?.name ?? "–"}</td><td>{e.shift.name}</td>
                <td>{e.manager?.name ?? "–"}</td><td>{e.deviceUserId ?? <span className="badge s-ABSENT">Not linked</span>}</td><td>{fmtDayYear(e.joinDate)}</td>
                <td className="num row-actions"><a href={`/admin/employees/${e.id}`} className="btn secondary small"><Icon name="pencil" />Edit</a><form action={toggleActive}><input type="hidden" name="id" value={e.id} /><button className={`small ${e.active ? "danger" : "secondary"}`}>{e.active ? "Deactivate" : "Activate"}</button></form></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="card" id="add">
        <CardHead icon="plus" title="Add employee" />
        <p className="sub">The device user ID is the number the person is enrolled under on the fingerprint machine.</p>
        {msg === "added" && <Alert>Employee added. Next: their joining checklist, under <a href="/admin/onboarding?show=new">Onboarding</a>.</Alert>}
        {msg === "invalid" && <Alert kind="error">Please check the fields. The password needs 8 or more characters.</Alert>}
        {msg === "duplicate" && <Alert kind="error">That code, email or device ID is already used.</Alert>}
        <form action={addEmployee} className="fields">
          <label>Employee code<input name="code" placeholder="e.g. E012" required /></label>
          <label>Full name<input name="name" required /></label>
          <label>Email<input name="email" type="email" placeholder="Optional" /></label>
          <label>Phone<input name="phone" placeholder="Optional" /></label>
          <label>Device user ID<input name="deviceUserId" placeholder="e.g. 12" /></label>
          <label>Joining date<input name="joinDate" type="date" required /></label>
          <label>Role<select name="role" defaultValue="EMPLOYEE"><option value="EMPLOYEE">Employee</option><option value="MANAGER">Manager</option><option value="ADMIN">HR admin</option></select></label>
          <label>Shift<select name="shiftId">{shifts.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.startTime}–{s.endTime})</option>)}</select></label>
          <label>Department<select name="departmentId"><option value="">–</option>{departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
          <label>Reports to<select name="managerId"><option value="">–</option>{employees.filter((e) => e.active && e.role !== "EMPLOYEE").map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</select></label>
          <label>Temporary password<input name="password" type="password" minLength={8} placeholder="8+ characters" required /></label>
          <button type="submit">Add employee</button>
        </form>
      </div>

      <div className="card" id="login">
        <CardHead icon="lock" title="Login name, password and role" />
        <p className="sub">Staff sign in with their login name (their first name; if two people share a first name, the second one gets their surname initial added, e.g. rahuls). Capital letters don&apos;t matter. To reset a forgotten password, type a temporary one here and tell the person; they choose their own the next time they sign in. Role: an HR admin sees the Manage pages (Employees, Reports, Salary, Setup) and can approve everyone&apos;s requests; a Manager approves the requests of people who report to them. You can&apos;t change your own role.</p>
        {msg === "login-saved" && <Alert>Saved{who ? ` for ${who}` : ""}.</Alert>}
        {msg === "login-invalid" && <Alert kind="error">Please type a new login name (letters or numbers), a temporary password of 8 or more characters, or pick a new role.</Alert>}
        {msg === "role-self" && <Alert kind="error">You can&apos;t change your own role. Ask another HR admin to do it.</Alert>}
        {msg === "login-taken" && <Alert kind="error">Someone else already has that login name. Please pick another, e.g. add the surname initial.</Alert>}
        <form action={updateLogin} className="fields">
          <label>Employee<select name="id">{employees.filter((e) => e.active).map((e) => <option key={e.id} value={e.id}>{e.name} (login: {e.loginName ?? "–"}, {ROLE_LABEL[e.role]})</option>)}</select></label>
          <label>New login name<input name="loginName" placeholder="Keep as is" autoCapitalize="none" autoComplete="off" /></label>
          <label>Role<select name="role" defaultValue=""><option value="">Keep as is</option><option value="EMPLOYEE">Employee</option><option value="MANAGER">Manager</option><option value="ADMIN">HR admin</option></select></label>
          <label>Temporary password<input name="password" type="text" minLength={8} placeholder="Keep as is" autoComplete="off" /></label>
          <button type="submit" className="secondary">Save</button>
        </form>
      </div>

      <div className="card" id="terms">
        <CardHead icon="clock" title="Change email, shift, department or probation" />
        <p className="sub">Leave a box as it is to keep that detail. Approval alerts and reminders go to the email address here. Move the Accounts team to the &quot;Flexi Accounts&quot; shift here. Probation is 6 months; the Director can extend it by up to 3 months.</p>
        {msg === "updated" && <Alert>Employee updated. Attendance uses the new shift from the next processing.</Alert>}
        {msg === "bad-email" && <Alert kind="error">That email address doesn&apos;t look right.</Alert>}
        {msg === "email-taken" && <Alert kind="error">Someone else already has that email address.</Alert>}
        <form action={updateTerms} className="fields">
          <label>Employee<select name="id">{employees.filter((e) => e.active).map((e) => <option key={e.id} value={e.id}>{e.code} · {e.name} ({e.shift.name}{e.email ? `, ${e.email}` : ""})</option>)}</select></label>
          <label>Email<input name="email" type="email" placeholder="Keep as is" autoComplete="off" /></label>
          <label>Shift<select name="shiftId"><option value="">Keep as is</option>{shifts.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
          <label>Department<select name="departmentId"><option value="">Keep as is</option>{departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
          <label>Probation (months)<input name="probationMonths" type="number" min={0} max={12} placeholder="Keep as is" /></label>
          <button type="submit" className="secondary">Save</button>
        </form>
      </div>

      <div className="card" id="import">
        <CardHead icon="upload" title="Add many employees from a file" />
        <p className="sub">Upload a list from your old attendance software (CSV with a code and a name on each line). Each code is also used as the person&apos;s number on the fingerprint machine. People marked as resigned are added as inactive, and people already on the list are skipped.</p>
        {msg?.startsWith("imported-") && (() => {
          const [, added, skipped, updated = "0", removed = "0"] = msg.split("-");
          return (
            <Alert>
              {added} employees added
              {Number(updated) > 0 ? `, ${updated} updated` : ""}
              {Number(removed) > 0 ? `, ${removed} not in the file switched off` : ""}
              {Number(skipped) > 0 ? `, ${skipped} skipped (already present or incomplete)` : ""}.
            </Alert>
          );
        })()}
        {msg === "import-invalid" && <Alert kind="error">Please choose a file and type a starting password of 8 or more characters.</Alert>}
        {msg === "import-empty" && <Alert kind="error">No employees were found in that file. It needs a code and a name on each line.</Alert>}
        <form action={importEmployees} className="inline">
          <input type="file" name="file" accept=".csv,.txt" required />
          <label className="grow">Starting password for everyone<input name="password" type="password" minLength={8} placeholder="8+ characters" required /></label>
          <label style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <input type="checkbox" name="replace" />
            Replace the whole list with this file (people not in it are switched off; HR admins are kept)
          </label>
          <button className="secondary">Import</button>
        </form>
      </div>
    </>
  );
}
