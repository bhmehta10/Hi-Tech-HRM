import { currentUser } from "@/lib/server/auth";
import { prisma } from "@/lib/server/db";
import { CODES } from "@/lib/domain/leave-policy";
import { openingBalanceReason } from "@/lib/domain/opening-balance";

export const dynamic = "force-dynamic";

const cell = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

/** CSV of active employees with their current opening balances, ready to fill in and upload. */
export async function GET() {
  const user = await currentUser();
  if (user?.role !== "ADMIN") return new Response("Forbidden", { status: 403 });
  const reason = openingBalanceReason();
  const [emps, entries] = await Promise.all([
    prisma.employee.findMany({ where: { active: true }, select: { id: true, code: true, name: true } }),
    prisma.leaveLedger.findMany({ where: { reason }, include: { leaveType: { select: { code: true } } } }),
  ]);
  const have = new Map(entries.map((e) => [`${e.employeeId}:${e.leaveType.code}`, String(Number(e.days))]));
  emps.sort((a, b) => Number(a.code) - Number(b.code) || a.code.localeCompare(b.code));
  const lines = ["code,name,PL,SL/CL"];
  for (const e of emps) {
    lines.push([e.code, e.name, have.get(`${e.id}:${CODES.pl}`) ?? "", have.get(`${e.id}:${CODES.slcl}`) ?? ""].map(cell).join(","));
  }
  return new Response(lines.join("\r\n") + "\r\n", {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="opening-leave-balances.csv"',
    },
  });
}
