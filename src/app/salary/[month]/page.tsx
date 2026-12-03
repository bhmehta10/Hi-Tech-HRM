import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/server/auth";
import { prisma } from "@/lib/server/db";
import { rupeesInWords, type SlipData, type SlipLine } from "@/lib/domain/salary";
import { fmtDayYear, fmtMonth, isMonth } from "@/components/format";
import { Alert } from "@/components/ui";
import { Logo } from "@/components/Logo";
import { PrintButton } from "@/components/PrintButton";

export const dynamic = "force-dynamic";

const COMPANY = "Hi-Tech Chemicals Converters Pvt. Ltd.";
const inr = (n: number) => n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export default async function SalarySlipPage({
  params, searchParams,
}: { params: Promise<{ month: string }>; searchParams: Promise<{ emp?: string }> }) {
  const user = await requireUser();
  const { month } = await params;
  const { emp } = await searchParams;
  if (!isMonth(month)) notFound();
  // HR can open anyone's slip, including before it is published; everyone else only their own published slip.
  const employeeId = user.role === "ADMIN" && emp ? Number(emp) : user.id;
  const slip = await prisma.payslip.findUnique({ where: { employeeId_month: { employeeId, month } }, include: { run: true } });
  if (!slip || (!slip.run.publishedAt && user.role !== "ADMIN")) notFound();
  const s = slip.data as unknown as SlipData;
  const e = s.employee;

  const rows = Math.max(s.earnings.length, s.deductions.length);
  const cell = (l: SlipLine | undefined) => (l ? <><td>{l.name}</td><td className="num">{inr(l.amount)}</td></> : <><td></td><td></td></>);
  const info: [string, string | number | undefined][] = [
    ["Employee code", e.code], ["Name", e.name], ["Designation", e.designation], ["Department", e.department],
    ["Date of joining", e.joinDate ? fmtDayYear(e.joinDate) : undefined], ["PAN", e.pan], ["UAN", e.uan], ["ESI number", e.esiNumber],
    ["Bank account", e.bankAccount ? `${e.bankAccount}${e.bankIfsc ? ` (${e.bankIfsc})` : ""}` : undefined],
    ["Days in month", s.days.inMonth], ["Paid days", s.days.paid], ["Loss of pay days", s.days.lop],
  ];

  return (
    <>
      <div className="row no-print" style={{ marginBottom: 16 }}>
        <Link href={user.role === "ADMIN" && emp ? `/admin/payroll?month=${month}` : "/salary"}>← Back</Link>
        <span className="spacer" />
        <PrintButton />
      </div>
      {!slip.run.publishedAt && <div className="no-print"><Alert kind="warn">Draft: this slip is not yet published, so the employee can&apos;t see it.</Alert></div>}
      <p className="muted no-print" style={{ marginTop: -6 }}>In the print window, choose &quot;Save as PDF&quot; to download.</p>

      <article className="card payslip">
        <header className="payslip-head">
          <Logo variant="red" height={34} />
          <div>
            <h1>{COMPANY}</h1>
            <p>Salary slip for {fmtMonth(month)}</p>
          </div>
        </header>

        <dl className="payslip-info">
          {info.filter(([, v]) => v !== undefined && v !== "").map(([k, v]) => (
            <div key={k}><dt>{k}</dt><dd>{v}</dd></div>
          ))}
        </dl>

        <div className="payslip-tables">
          {([["Earnings", s.earnings, "Gross earnings", s.gross], ["Deductions", s.deductions, "Total deductions", s.totalDeductions]] as const).map(([title, lines, totalLabel, total]) => (
            <table key={title} className="payslip-table">
              <thead><tr><th>{title}</th><th className="num">Amount (Rs)</th></tr></thead>
              <tbody>
                {Array.from({ length: rows }, (_, i) => <tr key={i}>{cell(lines[i])}</tr>)}
              </tbody>
              <tfoot><tr><th>{totalLabel}</th><th className="num">{inr(total)}</th></tr></tfoot>
            </table>
          ))}
        </div>

        <div className="payslip-net">
          <div><span>Net pay</span><strong>Rs {inr(s.net)}</strong></div>
          <p>{rupeesInWords(s.net)}</p>
        </div>

        {(s.employer.length > 0 || s.annualCtc) && (
          <p className="muted payslip-foot">
            {s.employer.length > 0 && <>Paid by the company on top of your salary: {s.employer.map((l) => `${l.name} Rs ${inr(l.amount)}`).join(", ")}. </>}
            {s.annualCtc ? <>Annual CTC: Rs {inr(s.annualCtc)}.</> : null}
          </p>
        )}
        <p className="muted payslip-foot">This is a computer-generated slip and does not need a signature.</p>
      </article>
    </>
  );
}
