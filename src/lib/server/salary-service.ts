import { prisma } from "./db";
import { monthSummaries } from "./payroll-service";
import { dateOnly } from "../domain/time";
import { calculateSalary, type Amount, type Gender, type PfMode, type SlipData } from "../domain/salary";

/** The salary structure that applies in a month for each employee (latest one starting on or before it). */
export async function structuresFor(month: string) {
  const all = await prisma.salaryStructure.findMany({
    where: { effectiveFrom: { lte: dateOnly(`${month}-01`) } },
    orderBy: { effectiveFrom: "desc" },
  });
  const map = new Map<number, (typeof all)[number]>();
  for (const s of all) if (!map.has(s.employeeId)) map.set(s.employeeId, s);
  return map;
}

export const earningsOf = (json: unknown) => (Array.isArray(json) ? (json as Amount[]) : []);

/** Works out every active employee's salary for the month from attendance and saves it as a draft. */
export async function calculateMonth(month: string, actorId: number) {
  const existing = await prisma.payrollRun.findUnique({ where: { month } });
  if (existing?.publishedAt) throw new Error("published");
  const [rows, structures, adjustments, employees] = await Promise.all([
    monthSummaries(month),
    structuresFor(month),
    prisma.salaryAdjustment.findMany({ where: { month } }),
    prisma.employee.findMany({ where: { active: true }, include: { department: true } }),
  ]);
  const empById = new Map(employees.map((e) => [e.id, e]));
  const slips: { employeeId: number; data: SlipData }[] = [];
  const missing: string[] = [];
  for (const r of rows) {
    const st = structures.get(r.id);
    const e = empById.get(r.id);
    if (!st || !e) { missing.push(`${r.code} ${r.name}`); continue; }
    const s = r.summary;
    const data = calculateSalary({
      month,
      employee: {
        code: e.code, name: e.name, designation: e.designation ?? undefined, department: e.department?.name,
        joinDate: e.joinDate.toISOString().slice(0, 10), pan: e.pan ?? undefined, uan: e.uan ?? undefined,
        esiNumber: e.esiNumber ?? undefined, bankAccount: e.bankAccount ?? undefined, bankIfsc: e.bankIfsc ?? undefined,
      },
      structure: {
        earnings: earningsOf(st.earnings), pf: st.pf as PfMode, esi: st.esi, pt: st.pt, tds: Number(st.tds),
        gender: (e.gender as Gender | null) ?? undefined, annualCtc: st.annualCtc === null ? undefined : Number(st.annualCtc),
      },
      days: {
        inMonth: s.daysInMonth, paid: s.paidDays, lop: s.lopDays, present: s.present + s.halfDays * 0.5,
        paidLeave: s.paidLeave, weeklyOffsHolidays: s.weeklyOffs + s.holidays, plEncashed: s.plEncashed,
        otHalfDays: s.otHalfDays,
      },
      adjustments: adjustments.filter((a) => a.employeeId === r.id).map((a) => ({ name: a.name, amount: Number(a.amount), deduction: a.deduction })),
    });
    slips.push({ employeeId: r.id, data });
  }
  await prisma.$transaction(async (tx) => {
    const run = existing
      ? await tx.payrollRun.update({ where: { id: existing.id }, data: { calculatedAt: new Date(), calculatedBy: actorId } })
      : await tx.payrollRun.create({ data: { month, calculatedBy: actorId } });
    await tx.payslip.deleteMany({ where: { runId: run.id } });
    await tx.payslip.createMany({
      data: slips.map(({ employeeId, data }) => ({
        runId: run.id, employeeId, month, data: data as object, gross: data.gross, deductions: data.totalDeductions, net: data.net,
      })),
    });
  });
  return { calculated: slips.length, missing };
}
