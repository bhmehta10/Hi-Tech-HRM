import { Fragment } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/server/auth";
import { prisma } from "@/lib/server/db";
import { companyProfile } from "@/lib/server/company";
import { rupeesInWords, type SlipData, type SlipLine } from "@/lib/domain/salary";
import { fmtDayYear, fmtMonth, fmtStamp, isMonth } from "@/components/format";
import { Alert } from "@/components/ui";
import { Logo } from "@/components/Logo";
import { PrintButton } from "@/components/PrintButton";

export const dynamic = "force-dynamic";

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
  const [slip, co] = await Promise.all([
    prisma.payslip.findUnique({ where: { employeeId_month: { employeeId, month } }, include: { run: true } }),
    companyProfile(),
  ]);
  if (!slip || (!slip.run.publishedAt && user.role !== "ADMIN")) notFound();
  const s = slip.data as unknown as SlipData;
  const e = s.employee;

  const details: [string, string | number | undefined][] = [
    ["Employee code", e.code], ["Employee name", e.name],
    ["Designation", e.designation], ["Department", e.department],
    ["Date of joining", e.joinDate ? fmtDayYear(e.joinDate) : undefined], ["PAN", e.pan],
    ["UAN", e.uan], ["ESI number", e.esiNumber],
    ["Bank account", e.bankAccount], ["IFSC", e.bankIfsc],
  ];
  const shown = details.filter(([, v]) => v !== undefined && v !== "");
  const pairs: [string, string | number | undefined][][] = [];
  for (let i = 0; i < shown.length; i += 2) pairs.push(shown.slice(i, i + 2));

  const rows = Math.max(s.earnings.length, s.deductions.length);
  const contact = [co.phone && `Tel: ${co.phone}`, co.email, co.website].filter(Boolean).join("  |  ");
  const regs = [
    co.cin && `CIN: ${co.cin}`, co.gstin && `GSTIN: ${co.gstin}`, co.pan && `PAN: ${co.pan}`, co.tan && `TAN: ${co.tan}`,
    co.pfCode && `PF Code: ${co.pfCode}`, co.esiCode && `ESI Code: ${co.esiCode}`, co.ptrc && `PTRC: ${co.ptrc}`,
  ].filter(Boolean) as string[];
  const earnCell = (l: SlipLine | undefined) =>
    l ? <><td>{l.name}</td><td className="num">{l.full !== undefined ? inr(l.full) : ""}</td><td className="num">{inr(l.amount)}</td></> : <><td /><td /><td /></>;
  const dedCell = (l: SlipLine | undefined) => (l ? <><td>{l.name}</td><td className="num">{inr(l.amount)}</td></> : <><td /><td /></>);

  return (
    <>
      <div className="row no-print" style={{ marginBottom: 16 }}>
        <Link href={user.role === "ADMIN" && emp ? `/admin/payroll?month=${month}` : "/salary"}>← Back</Link>
        <span className="spacer" />
        <PrintButton />
      </div>
      {!slip.run.publishedAt && <div className="no-print"><Alert kind="warn">Draft: this slip is not yet published, so the employee can&apos;t see it.</Alert></div>}
      {user.role === "ADMIN" && !co.address && (
        <div className="no-print"><Alert kind="warn">Add the company address and registration numbers on the <Link href="/admin/setup">Setup</Link> page so they print on the slip.</Alert></div>
      )}
      <p className="muted no-print" style={{ marginTop: -6 }}>In the print window, choose &quot;Save as PDF&quot; to download.</p>

      <article className="card payslip">
        <header className="ps-head">
          <div className="ps-logo"><Logo variant="red" height={44} /></div>
          <div className="ps-co">
            <h1>{co.name}</h1>
            {co.address && <p className="ps-addr">{co.address}</p>}
            {contact && <p>{contact}</p>}
          </div>
        </header>
        <div className="ps-title">Payslip for the month of {fmtMonth(month)}</div>

        <table className="ps-grid ps-details">
          <tbody>
            {pairs.map((p, i) => (
              <tr key={i}>
                {p.map(([k, v]) => <Fragment key={k}><th>{k}</th><td>{v}</td></Fragment>)}
                {p.length === 1 && <><th /><td /></>}
              </tr>
            ))}
          </tbody>
        </table>

        <table className="ps-grid ps-days">
          <thead><tr><th>Days in month</th><th>Days worked</th><th>Paid leave</th><th>Weekly offs &amp; holidays</th><th>Paid days</th><th>Loss of pay days</th></tr></thead>
          <tbody><tr>
            <td>{s.days.inMonth}</td><td>{s.days.present}</td><td>{s.days.paidLeave}</td><td>{s.days.weeklyOffsHolidays}</td>
            <td><b>{s.days.paid}</b></td><td>{s.days.lop}</td>
          </tr></tbody>
        </table>

        <div className="ps-pay">
          <table className="ps-grid">
            <thead><tr><th>Earnings</th><th className="num">Monthly rate</th><th className="num">Earned (Rs)</th></tr></thead>
            <tbody>{Array.from({ length: rows }, (_, i) => <tr key={i}>{earnCell(s.earnings[i])}</tr>)}</tbody>
            <tfoot><tr><th>Gross earnings</th><th className="num">{inr(s.earnings.reduce((n, l) => n + (l.full ?? 0), 0))}</th><th className="num">{inr(s.gross)}</th></tr></tfoot>
          </table>
          <table className="ps-grid">
            <thead><tr><th>Deductions</th><th className="num">Amount (Rs)</th></tr></thead>
            <tbody>{Array.from({ length: rows }, (_, i) => <tr key={i}>{dedCell(s.deductions[i])}</tr>)}</tbody>
            <tfoot><tr><th>Total deductions</th><th className="num">{inr(s.totalDeductions)}</th></tr></tfoot>
          </table>
        </div>

        <div className="ps-net">
          <div>
            <span>Net pay</span>
            <small>{rupeesInWords(s.net)}</small>
          </div>
          <strong>Rs {inr(s.net)}</strong>
        </div>

        {(s.employer.length > 0 || s.annualCtc) && (
          <table className="ps-grid ps-employer">
            <thead><tr><th colSpan={2}>Company contributions (not part of take-home pay)</th></tr></thead>
            <tbody>
              {s.employer.map((l) => <tr key={l.name}><td>{l.name}</td><td className="num">{inr(l.amount)}</td></tr>)}
              {s.annualCtc ? <tr><td>Annual cost to company (CTC)</td><td className="num">{inr(s.annualCtc)}</td></tr> : null}
            </tbody>
          </table>
        )}

        <footer className="ps-foot">
          <div className="ps-sign">
            <div>For {co.name}</div>
            <div className="ps-sign-line">{co.signatoryName ? `${co.signatoryName}${co.signatoryTitle ? `, ${co.signatoryTitle}` : ""}` : "Authorised Signatory"}</div>
          </div>
          <p>This is a computer-generated payslip and does not require a signature. Generated on {fmtStamp(slip.run.calculatedAt)}.</p>
          {regs.length > 0 && <p className="ps-regs">{regs.join("  ·  ")}</p>}
        </footer>
      </article>
    </>
  );
}
