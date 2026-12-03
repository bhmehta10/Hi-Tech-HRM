import { currentUser } from "@/lib/server/auth";
import { prisma } from "@/lib/server/db";
import { earningsOf, structuresFor } from "@/lib/server/salary-service";
import { STRUCTURE_TEMPLATE_HEADS, structureTemplateCsv } from "@/lib/domain/salary";
import { thisMonth } from "@/components/format";

export const dynamic = "force-dynamic";

/** Every active employee with their current salary structure, ready to fill in and upload. */
export async function GET() {
  const user = await currentUser();
  if (user?.role !== "ADMIN") return new Response("Forbidden", { status: 403 });
  const month = thisMonth();
  const [emps, structures] = await Promise.all([
    prisma.employee.findMany({ where: { active: true } }),
    structuresFor(month),
  ]);
  emps.sort((a, b) => Number(a.code) - Number(b.code) || a.code.localeCompare(b.code));
  const defaults = ["Basic", "HRA", "Conveyance", "Special Allowance"];
  const earningNames = [...defaults];
  for (const s of structures.values()) for (const e of earningsOf(s.earnings)) if (!earningNames.includes(e.name)) earningNames.push(e.name);
  const at = STRUCTURE_TEMPLATE_HEADS.indexOf("Basic");
  const heads = [...STRUCTURE_TEMPLATE_HEADS.slice(0, at), ...earningNames, ...STRUCTURE_TEMPLATE_HEADS.slice(at + defaults.length)];
  const rows = emps.map((e) => {
    const s = structures.get(e.id);
    const amt = new Map(earningsOf(s?.earnings).map((x) => [x.name, x.amount]));
    const yn = (b: boolean | undefined) => (b === undefined ? "" : b ? "Y" : "N");
    return [
      e.code, e.name, s ? s.effectiveFrom.toISOString().slice(0, 7) : month, e.designation ?? "", e.gender ?? "",
      ...earningNames.map((n) => amt.get(n) ?? ""),
      s?.annualCtc != null ? Number(s.annualCtc) : "",
      s ? (s.pf === "FULL" ? "Full" : s.pf === "CAPPED" ? "Y" : "N") : "",
      yn(s?.esi), s ? yn(s.pt) : "Y", s && Number(s.tds) ? Number(s.tds) : "",
      e.pan ?? "", e.uan ?? "", e.esiNumber ?? "", e.bankAccount ?? "", e.bankIfsc ?? "",
    ];
  });
  return new Response(structureTemplateCsv(rows, heads), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="salary-structures.csv"',
    },
  });
}
