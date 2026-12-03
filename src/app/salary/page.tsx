import Link from "next/link";
import { requireUser } from "@/lib/server/auth";
import { prisma } from "@/lib/server/db";
import { fmtMonth } from "@/components/format";
import { Empty, PageHead } from "@/components/ui";
import { Icon } from "@/components/Icon";

export const dynamic = "force-dynamic";

const inr = (n: number) => n.toLocaleString("en-IN", { maximumFractionDigits: 0 });

export default async function SalarySlipsPage() {
  const user = await requireUser();
  const slips = await prisma.payslip.findMany({
    where: { employeeId: user.id, run: { publishedAt: { not: null } } },
    orderBy: { month: "desc" },
  });
  return (
    <>
      <PageHead title="Salary slips" sub="Open a month to see the slip and download it as a PDF." />
      <div className="card flush table-wrap">
        <table>
          <thead><tr><th>Month</th><th className="num">Gross pay</th><th className="num">Deductions</th><th className="num">Net pay</th><th></th></tr></thead>
          <tbody>
            {slips.map((s) => (
              <tr key={s.id}>
                <td><Link href={`/salary/${s.month}`}>{fmtMonth(s.month)}</Link></td>
                <td className="num">{inr(Number(s.gross))}</td>
                <td className="num">{inr(Number(s.deductions))}</td>
                <td className="num"><strong>{inr(Number(s.net))}</strong></td>
                <td><Link href={`/salary/${s.month}`} className="btn secondary"><Icon name="download" />View slip</Link></td>
              </tr>
            ))}
          </tbody>
        </table>
        {slips.length === 0 && <Empty icon="rupee">No salary slips yet. They appear here once HR publishes a month&apos;s salary.</Empty>}
      </div>
    </>
  );
}
