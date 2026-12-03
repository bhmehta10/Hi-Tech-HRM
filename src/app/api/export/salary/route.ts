import { currentUser } from "@/lib/server/auth";
import { prisma } from "@/lib/server/db";
import { salaryRegisterCsv, type SlipData } from "@/lib/domain/salary";
import { isMonth } from "@/components/format";

export const dynamic = "force-dynamic";

/** The month's salary register (pay head columns and totals) for entering in Tally. */
export async function GET(req: Request) {
  const user = await currentUser();
  if (user?.role !== "ADMIN") return new Response("Forbidden", { status: 403 });
  const month = new URL(req.url).searchParams.get("month");
  if (!isMonth(month)) return new Response("month=YYYY-MM required", { status: 400 });
  const slips = await prisma.payslip.findMany({ where: { month }, include: { employee: { select: { code: true } } } });
  if (slips.length === 0) return new Response("Salary for this month has not been worked out yet.", { status: 404 });
  slips.sort((a, b) => Number(a.employee.code) - Number(b.employee.code) || a.employee.code.localeCompare(b.employee.code));
  return new Response(salaryRegisterCsv(slips.map((s) => s.data as unknown as SlipData)), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="salary-register-${month}.csv"`,
    },
  });
}
