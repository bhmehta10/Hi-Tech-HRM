import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/server/auth";
import { prisma } from "@/lib/server/db";
import { audit } from "@/lib/server/audit";
import { calculateMonth, structuresFor } from "@/lib/server/salary-service";
import { parseAdjustments, parseSalaryStructures, PF_WAGE_CEILING, type SlipData } from "@/lib/domain/salary";
import { dateOnly } from "@/lib/domain/time";
import { fmtMonth, fmtStamp, isMonth, thisMonth } from "@/components/format";
import { Alert, CardHead, Empty, PageHead, Person } from "@/components/ui";
import { Icon } from "@/components/Icon";

export const dynamic = "force-dynamic";

const inr = (n: number) => n.toLocaleString("en-IN", { maximumFractionDigits: 0 });

function message(msg: string | undefined): { kind?: "error" | "warn"; text: string } | undefined {
  if (!msg) return undefined;
  if (msg === "nofile") return { kind: "error", text: "Choose a file to upload." };
  if (msg === "published") return { kind: "error", text: "Slips for this month are already published. Take them back first to work the salary out again." };
  if (msg === "notlocked") return { kind: "error", text: "Lock the month's attendance on the Reports page before publishing slips, so the numbers can't change afterwards." };
  if (msg === "nosalary") return { kind: "error", text: "Work out the salary for this month first." };
  if (msg === "pub") return { text: "Salary slips published. Employees can now download them from Salary slips." };
  if (msg === "unpub") return { text: "Slips taken back. Employees can no longer see this month's slips." };
  let m = msg.match(/^st-(\d+)-(\d+)-(\d+)$/);
  if (m) return {
    kind: m[2] !== "0" || m[3] !== "0" ? "warn" : undefined,
    text: `Salary structure saved for ${m[1]} ${m[1] === "1" ? "person" : "people"}.` +
      (m[2] !== "0" ? ` ${m[2]} code(s) didn't match anyone.` : "") +
      (m[3] !== "0" ? ` ${m[3]} row(s) were skipped: check the code is there and not repeated, amounts are numbers, and PF / ESI / PT say Y or N (PF can also say Full).` : ""),
  };
  if (msg === "st-bad") return { kind: "error", text: "The file needs a code column and at least one pay column such as Basic." };
  m = msg.match(/^ex-(\d+)-(\d+)-(\d+)$/);
  if (m) return {
    kind: m[2] !== "0" || m[3] !== "0" ? "warn" : undefined,
    text: `Extras saved for ${m[1]} ${m[1] === "1" ? "person" : "people"}.` +
      (m[2] !== "0" ? ` ${m[2]} code(s) didn't match anyone.` : "") +
      (m[3] !== "0" ? ` ${m[3]} row(s) were skipped (repeated code or an amount that isn't a number).` : "") +
      " Work the salary out again to include them.",
  };
  m = msg.match(/^calc-(\d+)-(\d+)$/);
  if (m) return {
    kind: m[2] !== "0" ? "warn" : undefined,
    text: `Salary worked out for ${m[1]} ${m[1] === "1" ? "person" : "people"}.` +
      (m[2] !== "0" ? ` ${m[2]} active ${m[2] === "1" ? "person has" : "people have"} no salary structure yet and ${m[2] === "1" ? "was" : "were"} left out.` : ""),
  };
  return undefined;
}

export default async function PayrollPage({ searchParams }: { searchParams: Promise<{ month?: string; msg?: string }> }) {
  await requireUser(["ADMIN"]);
  const sp = await searchParams;
  const month = isMonth(sp.month) ? sp.month : thisMonth();
  const note = message(sp.msg);
  const [employees, structures, run, lock, extras] = await Promise.all([
    prisma.employee.findMany({ where: { active: true }, orderBy: { code: "asc" } }),
    structuresFor(month),
    prisma.payrollRun.findUnique({ where: { month }, include: { payslips: { include: { employee: { select: { code: true } } } } } }),
    prisma.attendanceLock.findUnique({ where: { month } }),
    prisma.salaryAdjustment.count({ where: { month } }),
  ]);
  employees.sort((a, b) => Number(a.code) - Number(b.code) || a.code.localeCompare(b.code));
  const slips = (run?.payslips ?? [])
    .sort((a, b) => Number(a.employee.code) - Number(b.employee.code) || a.employee.code.localeCompare(b.employee.code))
    .map((p) => ({ id: p.employeeId, data: p.data as unknown as SlipData }));
  const withStructure = employees.filter((e) => structures.has(e.id)).length;

  async function uploadStructures(form: FormData) {
    "use server";
    const u = await requireUser(["ADMIN"]);
    const m = String(form.get("month"));
    const file = form.get("file");
    if (!(file instanceof File) || file.size === 0) redirect(`/admin/payroll?month=${m}&msg=nofile`);
    const { rows, rejected } = parseSalaryStructures(await file.text(), isMonth(m) ? m : thisMonth());
    if (rows.length === 0 && rejected.length > 0 && rejected.length === (await file.text()).split(/\r?\n/).filter((l) => l.trim()).length) {
      redirect(`/admin/payroll?month=${m}&msg=st-bad`);
    }
    const emps = await prisma.employee.findMany({ select: { id: true, code: true } });
    const byCode = new Map(emps.map((e) => [e.code.toLowerCase(), e.id]));
    let done = 0, unknown = 0;
    for (const r of rows) {
      const employeeId = byCode.get(r.code.toLowerCase());
      if (!employeeId) { unknown++; continue; }
      const details = Object.fromEntries(
        Object.entries({ designation: r.designation, gender: r.gender, pan: r.pan, uan: r.uan, esiNumber: r.esiNumber, bankAccount: r.bankAccount, bankIfsc: r.bankIfsc })
          .filter(([, v]) => v !== undefined),
      );
      const data = { earnings: r.earnings as object[], pf: r.pf, esi: r.esi, pt: r.pt, tds: r.tds, annualCtc: r.annualCtc ?? null };
      const effectiveFrom = dateOnly(r.effectiveFrom);
      await prisma.$transaction([
        prisma.employee.update({ where: { id: employeeId }, data: details }),
        prisma.salaryStructure.upsert({
          where: { employeeId_effectiveFrom: { employeeId, effectiveFrom } },
          create: { employeeId, effectiveFrom, ...data },
          update: data,
        }),
      ]);
      done++;
    }
    await audit(u.id, "import", "SalaryStructure", undefined, { saved: done, unknown, rejected: rejected.length });
    revalidatePath("/admin/payroll");
    redirect(`/admin/payroll?month=${m}&msg=st-${done}-${unknown}-${rejected.length}`);
  }

  async function uploadExtras(form: FormData) {
    "use server";
    const u = await requireUser(["ADMIN"]);
    const m = String(form.get("month"));
    if (!isMonth(m)) return;
    const file = form.get("file");
    if (!(file instanceof File) || file.size === 0) redirect(`/admin/payroll?month=${m}&msg=nofile`);
    const run = await prisma.payrollRun.findUnique({ where: { month: m } });
    if (run?.publishedAt) redirect(`/admin/payroll?month=${m}&msg=published`);
    const { rows, rejected, codes } = parseAdjustments(await file.text());
    const emps = await prisma.employee.findMany({ select: { id: true, code: true } });
    const byCode = new Map(emps.map((e) => [e.code.toLowerCase(), e.id]));
    let done = 0, unknown = 0;
    for (const code of codes) {
      const employeeId = byCode.get(code.toLowerCase());
      if (!employeeId) { unknown++; continue; }
      // Uploading again replaces that person's extras for the month.
      await prisma.$transaction([
        prisma.salaryAdjustment.deleteMany({ where: { employeeId, month: m } }),
        prisma.salaryAdjustment.createMany({
          data: rows.filter((r) => r.code === code).map((r) => ({ employeeId, month: m, name: r.name, amount: r.amount, deduction: r.deduction })),
        }),
      ]);
      done++;
    }
    await audit(u.id, "import", "SalaryAdjustment", m, { saved: done, unknown, rejected: rejected.length });
    redirect(`/admin/payroll?month=${m}&msg=ex-${done}-${unknown}-${rejected.length}`);
  }

  async function calculate(form: FormData) {
    "use server";
    const u = await requireUser(["ADMIN"]);
    const m = String(form.get("month"));
    if (!isMonth(m)) return;
    let res;
    try { res = await calculateMonth(m, u.id); } catch { redirect(`/admin/payroll?month=${m}&msg=published`); }
    await audit(u.id, "calculate", "PayrollRun", m, { calculated: res.calculated, missing: res.missing.length });
    revalidatePath("/admin/payroll");
    redirect(`/admin/payroll?month=${m}&msg=calc-${res.calculated}-${res.missing.length}`);
  }

  async function togglePublish(form: FormData) {
    "use server";
    const u = await requireUser(["ADMIN"]);
    const m = String(form.get("month"));
    if (!isMonth(m)) return;
    const r = await prisma.payrollRun.findUnique({ where: { month: m } });
    if (!r) redirect(`/admin/payroll?month=${m}&msg=nosalary`);
    if (r.publishedAt) {
      await prisma.payrollRun.update({ where: { id: r.id }, data: { publishedAt: null, publishedBy: null } });
      await audit(u.id, "unpublish", "PayrollRun", m);
      redirect(`/admin/payroll?month=${m}&msg=unpub`);
    }
    if (!(await prisma.attendanceLock.findUnique({ where: { month: m } }))) redirect(`/admin/payroll?month=${m}&msg=notlocked`);
    await prisma.payrollRun.update({ where: { id: r.id }, data: { publishedAt: new Date(), publishedBy: u.id } });
    await audit(u.id, "publish", "PayrollRun", m);
    redirect(`/admin/payroll?month=${m}&msg=pub`);
  }

  const sum = (f: (s: SlipData) => number) => slips.reduce((n, s) => n + f(s.data), 0);
  const ded = (s: SlipData, re: RegExp) => s.deductions.filter((d) => re.test(d.name)).reduce((n, d) => n + d.amount, 0);
  const published = !!run?.publishedAt;

  return (
    <>
      <PageHead title="Salary" sub={`Salary structures, monthly salary and slips · ${fmtMonth(month)}`}>
        <form method="get" className="inline">
          <label>Month<input type="month" name="month" defaultValue={month} /></label>
          <button className="secondary">Show</button>
        </form>
      </PageHead>

      <p><a href={`/admin/payroll/payment?month=${month}`}>Salary payment for Tally: bank details, ledger names and payment file</a></p>

      {note && <Alert kind={note.kind}>{note.text}</Alert>}

      <div className="cols">
        <div className="card">
          <CardHead icon="rupee" title="1. Salary structure" />
          <p className="sub">
            Each person&apos;s fixed monthly pay. Download the list, fill in the monthly amount for Basic, HRA and the other parts
            (add or rename columns as you need), and put Y or N under PF, ESI and PT. PF &quot;Y&quot; takes 12% of Basic + DA up to
            Rs {inr(PF_WAGE_CEILING)}; write &quot;Full&quot; to take it on the whole Basic + DA. TDS is a fixed monthly amount.
            &quot;Effective from&quot; is the month the pay starts (e.g. 2026-12); for a raise, upload a new row with the new month.
          </p>
          <p className="muted">{withStructure} of {employees.length} active employees have a salary structure for {fmtMonth(month)}.</p>
          <p><a href="/api/export/salary-structures">Download the list to fill in</a></p>
          <form action={uploadStructures} className="inline">
            <input type="hidden" name="month" value={month} />
            <input type="file" name="file" accept=".csv,.txt" required />
            <button className="secondary"><Icon name="upload" />Upload</button>
          </form>
        </div>

        <div className="card">
          <CardHead icon="plus" title={`2. Extras for ${fmtMonth(month)}`} />
          <p className="sub">
            Optional one-off amounts for this month only, such as bonus, arrears, incentive or advance recovery. A column whose
            name says deduction, advance, recovery, loan, fine or TDS is taken off the pay; any other column is added.
            Uploading again replaces a person&apos;s extras for the month.
          </p>
          <p className="muted">{extras} extra {extras === 1 ? "item" : "items"} entered for this month.</p>
          <p><a href={`/api/export/salary-extras?month=${month}`}>Download the list to fill in</a></p>
          <form action={uploadExtras} className="inline">
            <input type="hidden" name="month" value={month} />
            <input type="file" name="file" accept=".csv,.txt" required />
            <button className="secondary" disabled={published}><Icon name="upload" />Upload</button>
          </form>
        </div>
      </div>

      <div className="card row">
        <div>
          <h2>3. Salary for {fmtMonth(month)}</h2>
          <div className="muted">
            {!run ? "Not worked out yet. Pay is worked out from paid days on the Reports page."
              : published ? `Published to employees on ${fmtStamp(run.publishedAt!)}.`
              : `Worked out ${fmtStamp(run.calculatedAt)}. Not yet visible to employees.`}
            {!lock && " Lock the month on the Reports page before publishing."}
          </div>
        </div>
        <span className="spacer" />
        <form action={calculate}><input type="hidden" name="month" value={month} /><button className="secondary" disabled={published}><Icon name="refresh" />{run ? "Work out again" : "Work out salary"}</button></form>
        {run && <form action={togglePublish}><input type="hidden" name="month" value={month} /><button className="secondary"><Icon name={published ? "lock" : "check"} />{published ? "Take slips back" : "Publish slips"}</button></form>}
        {run && <a href={`/api/export/salary?month=${month}`} className="btn secondary"><Icon name="download" />Salary register for Tally</a>}
        {published && <a href={`/admin/payroll/payment?month=${month}`} className="btn"><Icon name="rupee" />Pay through Tally</a>}
      </div>

      {slips.length > 0 && (
        <div className="grid" style={{ marginBottom: 18 }}>
          <div className="tile t-accent"><div className="stat">{slips.length}</div><div className="label">Slips</div></div>
          <div className="tile t-info"><div className="stat">{inr(sum((s) => s.gross))}</div><div className="label">Gross pay</div></div>
          <div className="tile t-warn"><div className="stat">{inr(sum((s) => s.totalDeductions))}</div><div className="label">Deductions</div></div>
          <div className="tile t-good"><div className="stat">{inr(sum((s) => s.net))}</div><div className="label">Net pay</div></div>
        </div>
      )}

      <div className="card flush table-wrap">
        <table>
          <thead><tr><th>Employee</th><th className="num">Paid days</th><th className="num">Gross</th><th className="num">PF</th><th className="num">ESI</th><th className="num">PT</th><th className="num">TDS</th><th className="num">Other ded.</th><th className="num">Net pay</th><th></th></tr></thead>
          <tbody>
            {slips.map(({ id, data: s }) => {
              const pf = ded(s, /^Provident/), esi = ded(s, /^ESI/), pt = ded(s, /^Professional/), tds = ded(s, /tds|income ?tax/i);
              return (
                <tr key={id}>
                  <td><Person name={s.employee.name} sub={s.employee.code} />{s.notes.length > 0 && <div className="muted" style={{ fontSize: 12 }}>{s.notes.join(" ")}</div>}</td>
                  <td className="num">{s.days.paid} / {s.days.inMonth}</td>
                  <td className="num">{inr(s.gross)}</td>
                  <td className="num">{pf ? inr(pf) : "–"}</td>
                  <td className="num">{esi ? inr(esi) : "–"}</td>
                  <td className="num">{pt ? inr(pt) : "–"}</td>
                  <td className="num">{tds ? inr(tds) : "–"}</td>
                  <td className="num">{s.totalDeductions - pf - esi - pt - tds ? inr(s.totalDeductions - pf - esi - pt - tds) : "–"}</td>
                  <td className="num"><strong>{inr(s.net)}</strong></td>
                  <td><a href={`/salary/${month}?emp=${id}`}>Slip</a></td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {slips.length === 0 && <Empty icon="rupee">{withStructure ? "Press \"Work out salary\" to see this month's pay." : "Upload salary structures first."}</Empty>}
      </div>

      {employees.length > withStructure && (
        <div className="card">
          <CardHead icon="alert" title="No salary structure yet" />
          <div className="chips">
            {employees.filter((e) => !structures.has(e.id)).map((e) => <span key={e.id} className="badge plain">{e.code} · {e.name}</span>)}
          </div>
        </div>
      )}
    </>
  );
}
