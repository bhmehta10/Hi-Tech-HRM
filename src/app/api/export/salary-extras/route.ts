import { currentUser } from "@/lib/server/auth";
import { prisma } from "@/lib/server/db";
import { structureTemplateCsv } from "@/lib/domain/salary";
import { isMonth } from "@/components/format";

export const dynamic = "force-dynamic";

const DEFAULT_HEADS = ["Bonus", "Arrears", "Incentive", "Advance recovery", "Other deduction"];

/** The month's extra earnings and deductions, as a list to fill in and upload. */
export async function GET(req: Request) {
  const user = await currentUser();
  if (user?.role !== "ADMIN") return new Response("Forbidden", { status: 403 });
  const month = new URL(req.url).searchParams.get("month");
  if (!isMonth(month)) return new Response("month=YYYY-MM required", { status: 400 });
  const [emps, extras] = await Promise.all([
    prisma.employee.findMany({ where: { active: true } }),
    prisma.salaryAdjustment.findMany({ where: { month } }),
  ]);
  emps.sort((a, b) => Number(a.code) - Number(b.code) || a.code.localeCompare(b.code));
  const heads = [...DEFAULT_HEADS];
  for (const x of extras) if (!heads.includes(x.name)) heads.push(x.name);
  const rows = emps.map((e) => [
    e.code, e.name,
    ...heads.map((h) => { const x = extras.find((a) => a.employeeId === e.id && a.name === h); return x ? Number(x.amount) : ""; }),
  ]);
  return new Response(structureTemplateCsv(rows, ["code", "name", ...heads]), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="salary-extras-${month}.csv"`,
    },
  });
}
