// Database side of attendance: loads punches, leave, holidays and regularisations,
// runs the pure rules in domain/attendance.ts and stores the result.
import { prisma } from "./db";
import { evaluateDay, punchWindow } from "../domain/attendance";
import { addDays, dateOnly, istDateString, monthDates } from "../domain/time";

export async function isMonthLocked(date: string): Promise<boolean> {
  return !!(await prisma.attendanceLock.findUnique({ where: { month: date.slice(0, 7) } }));
}

/** Recompute attendance for every active employee on one date. Skips locked months. */
export async function processDate(date: string): Promise<number> {
  if (await isMonthLocked(date)) return 0;
  const employees = await prisma.employee.findMany({
    where: { active: true, joinDate: { lte: dateOnly(date) } },
    include: { shift: true },
  });
  const holiday = await prisma.holiday.findUnique({ where: { date: dateOnly(date) } });
  let n = 0;
  for (const emp of employees) {
    const { from, to } = punchWindow(date, emp.shift);
    const monthStart = dateOnly(`${date.slice(0, 7)}-01`);
    const earlier = { employeeId: emp.id, date: { gte: monthStart, lt: dateOnly(date) } };
    const [punches, leave, reg, permissionsUsed, graceUsed] = await Promise.all([
      // Fingerprint machine punches (by machine number) and phone punches at a work site (by employee).
      prisma.rawPunch.findMany({
        where: {
          punchTime: { gte: from, lt: to },
          OR: [...(emp.deviceUserId ? [{ deviceUserId: emp.deviceUserId }] : []), { employeeId: emp.id, source: "location" }],
        },
        select: { punchTime: true },
      }),
      prisma.leaveRequest.findFirst({
        where: {
          employeeId: emp.id,
          status: "APPROVED",
          fromDate: { lte: dateOnly(date) },
          toDate: { gte: dateOnly(date) },
        },
        include: { leaveType: true },
      }),
      prisma.regularisation.findFirst({
        where: { employeeId: emp.id, date: dateOnly(date), status: "APPROVED" },
        orderBy: { decidedAt: "desc" },
      }),
      prisma.attendanceDay.count({ where: { ...earlier, permissionUsed: true } }),
      prisma.attendanceDay.count({ where: { ...earlier, graceUsed: true } }),
    ]);
    const visits = await prisma.customerVisit.findMany({
      where: { employeeId: emp.id, date: dateOnly(date), status: "APPROVED" },
    });
    const r = evaluateDay({
      date,
      shift: emp.shift,
      punches: punches.map((p) => p.punchTime),
      isHoliday: !!holiday,
      leaveCode: leave && !leave.halfDay ? leave.leaveType.code : null,
      halfDayLeaveCode: leave?.halfDay ? leave.leaveType.code : null,
      manual: reg ? { inTime: reg.inTime, outTime: reg.outTime } : null,
      permissionsUsed,
      graceUsed,
      visits: visits.map((v) => (v.fullDay ? { fullDay: true as const } : { from: v.fromTime!, to: v.toTime! })),
    });
    await prisma.attendanceDay.upsert({
      where: { employeeId_date: { employeeId: emp.id, date: dateOnly(date) } },
      create: { employeeId: emp.id, date: dateOnly(date), ...r, processedAt: new Date() },
      update: { ...r, processedAt: new Date() },
    });
    n++;
  }
  return n;
}

export async function processRange(from: string, to: string) {
  for (let d = from; d <= to; d = addDays(d, 1)) await processDate(d);
}

export async function processMonth(month: string) {
  const today = istDateString(new Date());
  for (const d of monthDates(month)) if (d <= today) await processDate(d);
}

/**
 * Re-run from a date to the end of its month (or today), so monthly permission and grace
 * counts on later days stay right after a change to an earlier day.
 */
export async function reprocessFrom(date: string) {
  const today = istDateString(new Date());
  const dates = monthDates(date.slice(0, 7)).filter((d) => d >= date && d <= today);
  for (const d of dates) await processDate(d);
}
