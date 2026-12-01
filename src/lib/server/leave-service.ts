import { Prisma } from "@prisma/client";
import { prisma } from "./db";
import {
  BALANCE_TRACKED, CODES, COMP_OFF_VALID_DAYS, MONTHLY_LIMITED, compOffToExpire, creditsDue, isConfirmed,
  leaveYearLabel, leaveYearStartMonth, plYearEnd,
} from "../domain/leave-policy";
import { addDays, dateOnly, istDateTime } from "../domain/time";
import { fmtDate } from "../../components/format";

export async function leaveBalances(employeeId: number) {
  const [types, sums] = await Promise.all([
    prisma.leaveType.findMany({ where: { active: true }, orderBy: { id: "asc" } }),
    prisma.leaveLedger.groupBy({ by: ["leaveTypeId"], where: { employeeId }, _sum: { days: true } }),
  ]);
  const map = new Map(sums.map((s) => [s.leaveTypeId, s._sum.days ?? new Prisma.Decimal(0)]));
  return types.map((t) => ({ ...t, tracked: BALANCE_TRACKED.has(t.code), balance: Number(map.get(t.id) ?? 0) }));
}

async function typeIds() {
  const types = await prisma.leaveType.findMany();
  return new Map(types.map((t) => [t.code, t.id]));
}

async function balanceOf(employeeId: number, leaveTypeId: number, before?: Date) {
  const r = await prisma.leaveLedger.aggregate({
    where: { employeeId, leaveTypeId, ...(before ? { createdAt: { lt: before } } : {}) },
    _sum: { days: true },
  });
  return Number(r._sum.days ?? 0);
}

async function creditOnce(employeeId: number, leaveTypeId: number, days: number, reason: string, expiresOn?: Date) {
  const exists = await prisma.leaveLedger.findFirst({ where: { employeeId, leaveTypeId, reason } });
  if (exists || days === 0) return false;
  await prisma.leaveLedger.create({ data: { employeeId, leaveTypeId, days, reason, expiresOn } });
  return true;
}

/**
 * Daily leave housekeeping (idempotent, safe to run every few minutes):
 * year-end PL encashment and SL/CL lapse, probation-to-PL transfer, monthly credits, comp-off expiry.
 */
export async function applyLeavePolicy(today: string) {
  const ids = await typeIds();
  const [prob, pl, slcl, co] = [CODES.probation, CODES.pl, CODES.slcl, CODES.compOff].map((c) => ids.get(c));
  if (!prob || !pl || !slcl || !co) return; // policy types not migrated yet
  const employees = await prisma.employee.findMany({ where: { active: true } });

  for (const e of employees) {
    const terms = { joinDate: fmtDate(e.joinDate), probationMonths: e.probationMonths };

    // 1. Year end for the leave year that just closed (runs from 1 April, before April's credit).
    const yearStart = `${leaveYearStartMonth(today)}-01`;
    const closed = leaveYearLabel(addDays(yearStart, -1));
    const cutoff = istDateTime(yearStart, "00:00");
    const plReason = `PL encashed ${closed}`;
    if (!(await prisma.leaveLedger.findFirst({ where: { employeeId: e.id, leaveTypeId: pl, reason: plReason } }))) {
      const plBal = await balanceOf(e.id, pl, cutoff);
      const { encash, lapse } = plYearEnd(plBal);
      if (encash > 0) await prisma.leaveLedger.create({ data: { employeeId: e.id, leaveTypeId: pl, days: -encash, reason: plReason } });
      if (lapse > 0) await prisma.leaveLedger.create({ data: { employeeId: e.id, leaveTypeId: pl, days: -lapse, reason: `PL lapsed ${closed}` } });
      const slBal = await balanceOf(e.id, slcl, cutoff);
      if (slBal > 0) await creditOnce(e.id, slcl, -slBal, `SL/CL lapsed ${closed}`);
    }

    // 2. Credits due now (the last probation month is credited before the transfer below).
    for (const c of creditsDue(terms, today)) {
      const id = ids.get(c.code);
      if (id) await creditOnce(e.id, id, c.days, c.reason);
    }

    // 3. On confirmation, unused probation leave moves into PL.
    if (isConfirmed(terms, today)) {
      const moved = "Moved from probation leave";
      if (!(await prisma.leaveLedger.findFirst({ where: { employeeId: e.id, leaveTypeId: pl, reason: moved } }))) {
        const b = await balanceOf(e.id, prob);
        await prisma.leaveLedger.create({ data: { employeeId: e.id, leaveTypeId: pl, days: Math.max(0, b), reason: moved } });
        if (b > 0) await prisma.leaveLedger.create({ data: { employeeId: e.id, leaveTypeId: prob, days: -b, reason: "Moved to PL on confirmation" } });
      }
    }

    // 4. Comp-off past its expiry date lapses (used oldest first).
    const coBal = await balanceOf(e.id, co);
    if (coBal > 0) {
      const live = await prisma.leaveLedger.aggregate({
        where: { employeeId: e.id, leaveTypeId: co, days: { gt: 0 }, expiresOn: { gte: dateOnly(today) } },
        _sum: { days: true },
      });
      const expire = compOffToExpire(coBal, Number(live._sum.days ?? 0));
      if (expire > 0) await prisma.leaveLedger.create({ data: { employeeId: e.id, leaveTypeId: co, days: -expire, reason: `Comp-off expired ${today}` } });
    }
  }
}

/** Credit an approved comp-off claim; it lapses COMP_OFF_VALID_DAYS after the day worked. */
export async function creditCompOff(employeeId: number, workedOn: string, days: number, claimId: number) {
  const co = (await typeIds()).get(CODES.compOff);
  if (!co) return;
  await creditOnce(employeeId, co, days, `Comp-off for ${workedOn} (claim #${claimId})`, dateOnly(addDays(workedOn, COMP_OFF_VALID_DAYS)));
}

/**
 * Leave days per month already requested or approved in the leave year of `date` for the
 * monthly limit (probation leave, PL and SL/CL only). Half days count 0.5.
 */
export async function limitedDaysByMonth(employeeId: number, date: string, chargeable: (from: string, to: string) => string[]) {
  const start = `${leaveYearStartMonth(date)}-01`;
  const reqs = await prisma.leaveRequest.findMany({
    where: {
      employeeId, status: { in: ["PENDING", "APPROVED"] },
      toDate: { gte: dateOnly(start) }, leaveType: { code: { in: [...MONTHLY_LIMITED] } },
    },
  });
  const out: Record<string, number> = {};
  for (const r of reqs) {
    const per = r.halfDay ? 0.5 : 1;
    for (const d of chargeable(fmtDate(r.fromDate), fmtDate(r.toDate))) {
      if (d < start) continue;
      out[d.slice(0, 7)] = (out[d.slice(0, 7)] ?? 0) + per;
    }
  }
  return out;
}

/** Ledger days encashed per employee in a month ("YYYY-MM"), for the Tally export. */
export async function encashedInMonth(month: string): Promise<Map<number, number>> {
  const start = istDateTime(`${month}-01`, "00:00");
  const [y, m] = month.split("-").map(Number);
  const next = istDateTime(`${m === 12 ? y + 1 : y}-${String(m === 12 ? 1 : m + 1).padStart(2, "0")}-01`, "00:00");
  const rows = await prisma.leaveLedger.findMany({
    where: { reason: { startsWith: "PL encashed" }, createdAt: { gte: start, lt: next } },
  });
  const out = new Map<number, number>();
  for (const r of rows) out.set(r.employeeId, (out.get(r.employeeId) ?? 0) - Number(r.days));
  return out;
}
