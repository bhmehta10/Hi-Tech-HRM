import Link from "next/link";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/server/auth";
import { prisma } from "@/lib/server/db";
import { audit } from "@/lib/server/audit";
import { companyProfile } from "@/lib/server/company";
import { checklists, isOpenToStaff, loadDefaults, onboardingDates } from "@/lib/server/onboarding";
import { DEPT_MATCH } from "@/lib/domain/onboarding-defaults";
import { addDays, dateOnly, todayIst } from "@/lib/domain/time";
import { OnboardingTabs, Progress } from "@/components/onboarding";
import { fmtDayYear, fmtStamp } from "@/components/format";
import { Alert, CardHead, Empty, PageHead, Person } from "@/components/ui";

export const dynamic = "force-dynamic";

const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));

export default async function OnboardingPage({ searchParams }: { searchParams: Promise<{ msg?: string; show?: string }> }) {
  await requireUser(["ADMIN"]);
  const { msg, show } = await searchParams;
  const today = todayIst();
  const [dates, lists, itemCount, drafts, noDept, departments, published, unsetLines, unsetPolicies] = await Promise.all([
    onboardingDates(), checklists(), prisma.checklistItem.count(),
    prisma.policy.count({ where: { active: true, versions: { none: { publishedAt: { not: null } } } } }),
    prisma.employee.findMany({ where: { active: true, noChecklist: false, departmentId: null }, select: { name: true }, orderBy: { name: "asc" } }),
    prisma.department.findMany({ orderBy: { name: "asc" } }),
    prisma.policy.count({ where: { active: true, versions: { some: { publishedAt: { not: null } } } } }),
    prisma.checklistItem.count({ where: { active: true, everyone: false, departments: { none: {} } } }),
    prisma.policy.count({ where: { active: true, everyone: false, departments: { none: {} } } }),
  ]);
  const open = isOpenToStaff(dates);

  async function load() {
    "use server";
    const u = await requireUser(["ADMIN"]);
    const added = await loadDefaults(u.id);
    revalidatePath("/admin/onboarding");
    redirect(`/admin/onboarding?msg=${added ? "loaded" : "loaded-none"}`);
  }

  async function saveDates(form: FormData) {
    "use server";
    const u = await requireUser(["ADMIN"]);
    const due = String(form.get("due") ?? ""), from = String(form.get("from") ?? "");
    if (!isDate(due) || !isDate(from)) redirect("/admin/onboarding?msg=dates");
    const p = await companyProfile();
    const openOn = form.get("do") === "close" ? null : (p.onboardingOpenOn ?? dateOnly(todayIst()));
    await prisma.companyProfile.update({ where: { id: 1 }, data: { onboardingOpenOn: openOn, onboardingExistingDue: dateOnly(due), onboardingNewFrom: dateOnly(from) } });
    await audit(u.id, openOn ? "open" : "close", "Onboarding", undefined, { due, from });
    revalidatePath("/admin/onboarding");
    redirect(`/admin/onboarding?msg=${openOn ? (p.onboardingOpenOn ? "saved" : "opened") : "closed"}`);
  }

  if (itemCount === 0) {
    return (
      <>
        <PageHead title="Onboarding" sub="Documents to collect, joining steps, and policies to sign, for each department." />
        <div className="card">
          <CardHead icon="check" title="Start with the recommended set" />
          <p>This adds a checklist of documents and joining steps, and draft policies for everyone and for Accounts, Sales, Warehouse, Purchase, and HR. You can change all of it. Staff see nothing until you open it to them.</p>
          {departments.length === 0
            ? <Alert kind="warn">Add your departments first, on the <Link href="/admin/setup">Setup</Link> page, so each one gets its own list.</Alert>
            : (
              <ul className="plain-list">
                {Object.values(DEPT_MATCH).map((m) => {
                  const own = departments.filter((d) => m.test.test(d.name)).map((d) => d.name).join(", ");
                  return <li key={m.label}><b>{m.label} lines:</b> {own ? `go to your ${own} department` : "no matching department yet. Add it on the Setup page first, or choose one afterwards."}</li>;
                })}
              </ul>
            )}
          <form action={load}><button type="submit">Add the recommended set</button></form>
        </div>
      </>
    );
  }

  const waiting = lists.flatMap((c) => c.entries.filter((x) => x.state === "checking").map((x) => ({ c, x }))).sort((a, b) => +a.x.answer!.uploadedAt - +b.x.answer!.uploadedAt);
  const late = lists.filter((c) => c.overdue > 0).length;
  const finished = lists.filter((c) => c.done === c.total).length;
  const shown = lists
    .filter((c) => (show === "late" ? c.overdue > 0 : show === "new" ? c.employee.isNew : true))
    .sort((a, b) => b.overdue - a.overdue || a.done / (a.total || 1) - b.done / (b.total || 1));

  return (
    <>
      <PageHead title="Onboarding" sub="Documents to collect, joining steps, and policies to sign, for each department.">
        <a href="/api/export/signoffs" className="btn secondary">Download signatures</a>
      </PageHead>
      <OnboardingTabs at="" />

      {msg === "loaded" && <Alert>The recommended set was added. Look through Checklist and Policies, publish the policies you want, then open it to staff below.</Alert>}
      {msg === "loaded-none" && <Alert kind="info">Everything in the recommended set is already here.</Alert>}
      {msg === "opened" && <Alert>Open. Staff now see their list under &quot;Documents and policies&quot;.</Alert>}
      {msg === "saved" && <Alert>Dates saved.</Alert>}
      {msg === "closed" && <Alert kind="info">Hidden from staff. Nothing was deleted.</Alert>}
      {msg === "dates" && <Alert kind="error">Please fill in both dates.</Alert>}

      <div className="card" id="open">
        <CardHead icon="calendar" title={open ? "Open to staff" : "Not open to staff yet"}>
          <span className={`badge ${open ? "s-PRESENT" : "s-PENDING"}`}>{open ? `Since ${fmtDayYear(dates.openOn!)}` : "Only HR sees this"}</span>
        </CardHead>
        {drafts > 0 && <p className="sub">{published} polic{published === 1 ? "y is" : "ies are"} published and {drafts} {drafts === 1 ? "is" : "are"} still a draft. <Link href="/admin/onboarding/policies">Finish and publish them</Link> so people can sign.</p>}
        {unsetLines + unsetPolicies > 0 && <Alert kind="warn">Nobody gets {[unsetLines && `${unsetLines} checklist line${unsetLines === 1 ? "" : "s"}`, unsetPolicies && `${unsetPolicies} polic${unsetPolicies === 1 ? "y" : "ies"}`].filter(Boolean).join(" and ")} yet, because no department is chosen. Open <Link href="/admin/onboarding/checklist">Checklist</Link> or <Link href="/admin/onboarding/policies">Policies</Link> and choose one, or stop asking for them.</Alert>}
        {noDept.length > 0 && <Alert kind="warn">No department set, so they get only the lines meant for everyone: {noDept.map((e) => e.name).join(", ")}. Set it on the <Link href="/admin/employees">Employees</Link> page.</Alert>}
        <form action={saveDates} className="fields">
          <label>Existing staff finish by<input type="date" name="due" required defaultValue={dates.existingDue ?? addDays(today, 30)} /></label>
          <label>New joiners are those who joined on or after<input type="date" name="from" required defaultValue={dates.newFrom ?? `${today.slice(0, 7)}-01`} /></label>
          <div className="form-actions">
            <button type="submit" name="do" value="open">{open ? "Save dates" : "Open to staff"}</button>
            {open && <button type="submit" name="do" value="close" className="secondary">Hide from staff</button>}
          </div>
        </form>
      </div>

      {waiting.length > 0 && (
        <div className="card" id="check">
          <CardHead icon="inbox" title={`${waiting.length} document${waiting.length === 1 ? "" : "s"} to check`} />
          <div className="list">
            {waiting.map(({ c, x }) => (
              <div key={x.answer!.id}>
                <Person name={c.employee.name} sub={`${x.title}, sent ${fmtStamp(x.answer!.uploadedAt)}`} />
                <span className="spacer" />
                <Link href={`/admin/onboarding/person/${c.employee.id}#item-${x.itemId}`} className="btn small">Check</Link>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="card flush">
        <CardHead icon="users" title="People">
          <span className="muted">{finished} of {lists.length} finished</span>
        </CardHead>
        <div className="pad">
          <div className="chips">
            {([["", `All (${lists.length})`], ["late", `Late (${late})`], ["new", `New joiners (${lists.filter((c) => c.employee.isNew).length})`]] as const).map(([k, l]) => (
              <Link key={k} href={k ? `/admin/onboarding?show=${k}` : "/admin/onboarding"} className={`btn small ${(show ?? "") === k ? "" : "secondary"}`}>{l}</Link>
            ))}
          </div>
        </div>
        <div className="table-wrap">
          <table>
            <thead><tr><th>Employee</th><th>Finished</th><th>Employee to do</th><th>HR to do</th><th>To check</th><th>Late</th><th></th></tr></thead>
            <tbody>
              {shown.map((c) => (
                <tr key={c.employee.id}>
                  <td><Link href={`/admin/onboarding/person/${c.employee.id}`} className="plain-link"><Person name={c.employee.name} sub={`${c.employee.department ?? "No department"}${c.employee.isNew ? ", new joiner" : ""}`} /></Link></td>
                  <td><div className="mini-progress"><Progress done={c.done} total={c.total} /><span>{c.done} / {c.total}</span></div></td>
                  <td>{c.mine || "–"}</td><td>{c.hr || "–"}</td>
                  <td>{c.toCheck ? <span className="badge s-LEAVE">{c.toCheck}</span> : "–"}</td>
                  <td>{c.overdue ? <span className="badge s-ABSENT">{c.overdue}</span> : "–"}</td>
                  <td className="num"><Link href={`/admin/onboarding/person/${c.employee.id}`} className="btn small secondary">Open</Link></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {shown.length === 0 && <Empty icon="users">Nobody here.</Empty>}
      </div>
    </>
  );
}
