import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/server/auth";
import { prisma } from "@/lib/server/db";
import { audit } from "@/lib/server/audit";
import { companyProfile } from "@/lib/server/company";
import { monthPayments } from "@/lib/server/tally-payment-service";
import { cleanAccount, cleanIfsc, isAccount, isIfsc, TRANSFER_MODES } from "@/lib/domain/tally-payment";
import { istDateString } from "@/lib/domain/time";
import { fmtMonth, fmtStamp, isMonth, thisMonth } from "@/components/format";
import { Alert, CardHead, Empty, PageHead, Person } from "@/components/ui";
import { Icon } from "@/components/Icon";

export const dynamic = "force-dynamic";

const inr = (n: number) => n.toLocaleString("en-IN", { maximumFractionDigits: 0 });

const MESSAGES: Record<string, { kind?: "error" | "warn"; text: string }> = {
  settings: { text: "Tally names saved." },
  nobank: { kind: "error", text: "Enter the name of your ICICI ledger in Tally." },
  people: { text: "Ledger names and bank details saved." },
  "people-bad": { kind: "error", text: "Some bank details were not saved because they don't look right. An account number is 9 to 18 digits, and an IFSC is 11 characters with a zero in the fifth place. Everything else was saved." },
  date: { kind: "error", text: "Choose the payment date." },
  who: { kind: "error", text: "Choose who the test payment is for." },
  notready: { kind: "error", text: "Publish this month's salary slips first, so the amounts are final." },
  fix: { kind: "error", text: "Fix the points listed below, then download again." },
  "fix-test": { kind: "error", text: "Enter your ICICI ledger name, and check that person's account number and IFSC, then try again." },
  again: { kind: "warn", text: "This month's file was already downloaded. To download it again, tick the box to confirm the first one won't be paid too." },
};

export default async function SalaryPaymentPage({ searchParams }: { searchParams: Promise<{ month?: string; msg?: string }> }) {
  await requireUser(["ADMIN"]);
  const sp = await searchParams;
  const month = isMonth(sp.month) ? sp.month : thisMonth();
  const note = sp.msg ? MESSAGES[sp.msg] : undefined;
  const [company, { run, check }, employees] = await Promise.all([
    companyProfile(),
    monthPayments(month),
    prisma.employee.findMany({ where: { active: true, role: { not: "ADMIN" } } }),
  ]);
  // Someone who has a slip but has since left, or an HR admin who draws a salary, still needs a row.
  const known = new Set(employees.map((e) => e.id));
  const extraIds = [...new Set([...(run?.payslips.map((p) => p.employeeId) ?? []),
    ...(await prisma.salaryStructure.findMany({ where: { employee: { active: true } }, select: { employeeId: true } })).map((s) => s.employeeId)])]
    .filter((id) => !known.has(id));
  if (extraIds.length) employees.push(...await prisma.employee.findMany({ where: { id: { in: extraIds } } }));
  employees.sort((a, b) => Number(a.code) - Number(b.code) || a.code.localeCompare(b.code));
  const net = new Map(run?.payslips.map((p) => [p.employeeId, Number(p.net)]) ?? []);
  const published = !!run?.publishedAt;
  const total = check.payable.reduce((n, p) => n + p.amount, 0);
  const today = istDateString(new Date());
  const oneLedger = !!company.tallySalaryLedger;

  async function saveSettings(form: FormData) {
    "use server";
    const u = await requireUser(["ADMIN"]);
    const m = String(form.get("month"));
    const get = (k: string) => String(form.get(k) ?? "").trim();
    const bank = get("bankLedger");
    if (!bank) redirect(`/admin/payroll/payment?month=${m}&msg=nobank`);
    const mode = get("transferMode");
    const data = {
      tallyBankLedger: bank, tallySalaryLedger: get("salaryLedger") || null, tallyVoucherType: get("voucherType") || "Payment",
      tallyTransferMode: (TRANSFER_MODES as readonly string[]).includes(mode) ? mode : null,
    };
    await prisma.companyProfile.update({ where: { id: 1 }, data });
    await audit(u.id, "update", "TallySettings", undefined, data);
    revalidatePath("/admin/payroll/payment");
    redirect(`/admin/payroll/payment?month=${m}&msg=settings`);
  }

  async function savePeople(form: FormData) {
    "use server";
    const u = await requireUser(["ADMIN"]);
    const m = String(form.get("month"));
    const ids = form.getAll("id").map(Number).filter(Number.isInteger);
    const emps = await prisma.employee.findMany({ where: { id: { in: ids } } });
    let bad = false;
    for (const e of emps) {
      const ledger = String(form.get(`ledger-${e.id}`) ?? "").trim() || null;
      const acc = cleanAccount(String(form.get(`acc-${e.id}`) ?? "")) || null;
      const ifsc = cleanIfsc(String(form.get(`ifsc-${e.id}`) ?? "")) || null;
      const data: { tallyLedger?: string | null; bankAccount?: string | null; bankIfsc?: string | null } = {};
      if (ledger !== e.tallyLedger) data.tallyLedger = ledger;
      if (acc !== e.bankAccount) { if (acc && !isAccount(acc)) bad = true; else data.bankAccount = acc; }
      if (ifsc !== e.bankIfsc) { if (ifsc && !isIfsc(ifsc)) bad = true; else data.bankIfsc = ifsc; }
      const changed = Object.keys(data);
      if (changed.length === 0) continue;
      await prisma.employee.update({ where: { id: e.id }, data });
      // The log says what changed and the last digits, never the whole account number.
      await audit(u.id, "update", "BankDetails", e.id, { changed, ...(data.bankAccount ? { accountEnding: data.bankAccount.slice(-4) } : {}) });
    }
    revalidatePath("/admin/payroll/payment");
    redirect(`/admin/payroll/payment?month=${m}&msg=${bad ? "people-bad" : "people"}`);
  }

  return (
    <>
      <PageHead title="Salary payment for Tally" sub={`Pay ${fmtMonth(month)} salaries from ICICI through Tally`}>
        <form method="get" className="inline">
          <label>Month<input type="month" name="month" defaultValue={month} /></label>
          <button className="secondary">Show</button>
        </form>
      </PageHead>
      <p><a href={`/admin/payroll?month=${month}`}>Back to Salary</a></p>

      {note && <Alert kind={note.kind}>{note.text}</Alert>}

      <div className="card">
        <CardHead icon="download" title={`Payment file for ${fmtMonth(month)}`} />
        {!published ? (
          <p className="sub">{run ? "Publish this month's slips on the Salary page first, so the amounts are final." : "Salary for this month has not been worked out yet."}</p>
        ) : (
          <>
            <p className="sub"><strong>{check.payable.length} {check.payable.length === 1 ? "payment" : "payments"}, Rs {inr(total)} in total.</strong> The file only makes the entries in Tally. No money moves until you send them to ICICI from Tally.</p>
            {check.errors.length > 0 && <Alert kind="error">{check.errors.map((e) => <div key={e}>{e}</div>)}</Alert>}
            {check.warnings.length > 0 && <Alert kind="warn">{check.warnings.map((w) => <div key={w}>{w}</div>)}</Alert>}
            {run?.paymentFileAt && (
              <Alert kind="warn">Already downloaded on {fmtStamp(run.paymentFileAt)}. If those entries are in Tally, delete them there before importing a new file, or people could be paid twice.</Alert>
            )}
            <form action="/api/export/salary-payment" method="post" className="inline" id="pay-file">
              <input type="hidden" name="month" value={month} />
              <label>Payment date<input type="date" name="date" defaultValue={today} required /></label>
              {run?.paymentFileAt && <label className="check"><input type="checkbox" name="again" required /> I have made sure the earlier file won&apos;t be paid too</label>}
              <button disabled={check.errors.length > 0 || check.payable.length === 0}><Icon name="download" />Download payment file</button>
            </form>
          </>
        )}
        <p className="muted" style={{ marginTop: 14 }}>
          In Tally: press Alt+O, choose Transactions, pick the file and say Yes to the backup. Check the entries in the Day Book,
          then send them from the e-Payments report as you do for other ICICI payments.
        </p>
      </div>

      <div className="cols">
        <div className="card">
          <CardHead icon="settings" title="Names in Tally" />
          <p className="sub">Type each name exactly as it appears in Tally.</p>
          <form action={saveSettings} className="stack" id="tally-names">
            <input type="hidden" name="month" value={month} />
            <label>ICICI bank ledger<input name="bankLedger" defaultValue={company.tallyBankLedger ?? ""} required /></label>
            <label>One ledger for all salaries (leave empty if each person has their own)<input name="salaryLedger" defaultValue={company.tallySalaryLedger ?? ""} placeholder="e.g. Salary Payable" /></label>
            <label>Voucher type<input name="voucherType" defaultValue={company.tallyVoucherType} /></label>
            <label>Transfer mode
              <select name="transferMode" defaultValue={company.tallyTransferMode ?? ""}>
                <option value="">Let Tally decide</option>
                {TRANSFER_MODES.map((t) => <option key={t}>{t}</option>)}
              </select>
            </label>
            <button className="secondary">Save names</button>
          </form>
        </div>

        <div className="card">
          <CardHead icon="check" title="Try it with Rs 1 first" />
          <p className="sub">
            Makes a file with one Rs 1 payment to the person you choose. Import it in Tally and check that it shows as ready to send
            in the e-Payments report. Then either send it, or delete the entry.
          </p>
          <form action="/api/export/salary-payment" method="post" className="stack" id="test-file">
            <input type="hidden" name="month" value={month} />
            <label>Pay Rs 1 to
              <select name="test" required defaultValue="">
                <option value="" disabled>Choose a person</option>
                {employees.filter((e) => e.active).map((e) => <option key={e.id} value={e.id}>{e.code} · {e.name}</option>)}
              </select>
            </label>
            <label>Payment date<input type="date" name="date" defaultValue={today} required /></label>
            <button className="secondary"><Icon name="download" />Download test file</button>
          </form>
        </div>
      </div>

      <form action={savePeople} id="people">
        <input type="hidden" name="month" value={month} />
        <div className="card flush">
          <CardHead icon="users" title="Ledger names and bank details" />
          <p className="sub pad" style={{ margin: 0 }}>
            {oneLedger ? `Everyone is paid against "${company.tallySalaryLedger}", so the ledger column is not used.` : "Leave the ledger empty if it is the same as the person's name here."}
            {" "}Bank details must match the ones saved in Tally, or Tally will ask you to confirm the difference.
          </p>
          <div className="table-wrap">
            <table>
              <thead><tr><th>Employee</th><th>Ledger in Tally</th><th>Bank account number</th><th>IFSC</th><th className="num">Net pay</th></tr></thead>
              <tbody>
                {employees.map((e) => (
                  <tr key={e.id}>
                    <td><input type="hidden" name="id" value={e.id} /><Person name={e.name} sub={e.code} /></td>
                    <td><input name={`ledger-${e.id}`} aria-label={`Tally ledger for ${e.name}`} defaultValue={e.tallyLedger ?? ""} placeholder={e.name} style={{ width: 160 }} /></td>
                    <td><input name={`acc-${e.id}`} aria-label={`Bank account of ${e.name}`} defaultValue={e.bankAccount ?? ""} inputMode="numeric" autoComplete="off" style={{ width: 172 }} /></td>
                    <td><input name={`ifsc-${e.id}`} aria-label={`IFSC of ${e.name}`} defaultValue={e.bankIfsc ?? ""} autoComplete="off" maxLength={14} style={{ width: 132 }} /></td>
                    <td className="num">{net.has(e.id) ? <strong>{inr(net.get(e.id)!)}</strong> : "–"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {employees.length === 0 && <Empty icon="users">No employees yet.</Empty>}
          </div>
          {employees.length > 0 && <div className="pad" style={{ paddingTop: 16 }}><button className="secondary">Save details</button></div>}
        </div>
      </form>
    </>
  );
}
