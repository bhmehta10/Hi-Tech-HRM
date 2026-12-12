// Turns one employee's punches for one day into an attendance status.
// Pure function: no database access, so the rules are easy to test and re-run.
import { addDays, istDateTime, minutesBetween, weekday } from "./time";

export type DayStatus =
  | "PRESENT"
  | "HALF_DAY"
  | "ABSENT"
  | "MISSED_PUNCH"
  | "WEEKLY_OFF"
  | "HOLIDAY"
  | "LEAVE";

export interface ShiftRules {
  startTime: string; // "HH:MM"
  endTime: string; // "HH:MM"; earlier than start means next day
  graceMinutes: number;
  fullDayMinutes: number;
  halfDayMinutes: number;
  otThresholdMinutes: number;
  weeklyOffs: number[];
  /** Flexi timing: latest on-time first punch ("HH:MM"). startTime is the earliest counted start. */
  latestStart?: string | null;
  permissionMinutes?: number;
  permissionsPerMonth?: number;
  graceUsesPerMonth?: number;
  /**
   * Flexi with a fixed out time (warehouse): a full day is a first punch by latestStart and a
   * last punch at or after endTime, however early the person came. Early going is measured
   * from endTime instead of "full day minutes from the first punch".
   */
  fixedEnd?: boolean;
  /** "HH:MM": on a full day, a last punch after this time earns half a day's pay as overtime (warehouse) */
  otHalfDayAfter?: string | null;
}

export interface DayContext {
  date: string; // "YYYY-MM-DD"
  shift: ShiftRules;
  punches: Date[]; // any order, may include punches outside the window
  isHoliday: boolean;
  leaveCode?: string | null; // approved full-day leave
  /** Approved regularisation overrides punches. */
  manual?: { inTime: string; outTime: string } | null;
  /** Approved half-day leave on this date (the other half must be worked). */
  halfDayLeaveCode?: string | null;
  /** Flexi: permissions and grace already used earlier in the same month. */
  permissionsUsed?: number;
  graceUsed?: number;
  /** Approved customer visits (on duty out of office). This time counts as worked. */
  visits?: Visit[];
}

/** A customer visit: the whole working day, or a stretch of it ("HH:MM" to "HH:MM"). */
export type Visit = { fullDay: true } | { fullDay?: false; from: string; to: string };

export interface DayResult {
  status: DayStatus;
  firstIn: Date | null;
  lastOut: Date | null;
  workedMinutes: number;
  lateMinutes: number;
  otMinutes: number;
  leaveCode: string | null;
  permissionUsed: boolean;
  graceUsed: boolean;
  /** Stayed past the shift's overtime time on a full day: half a day's extra pay */
  otHalfDay: boolean;
  /** Minutes spent on approved customer visits that day (0 if none). */
  visitMinutes: number;
}

/** Shift start/end as instants; night shifts end on the next calendar day. */
export function shiftBounds(date: string, shift: ShiftRules): { start: Date; end: Date } {
  const start = istDateTime(date, shift.startTime);
  const endDate = shift.endTime <= shift.startTime ? addDays(date, 1) : date;
  return { start, end: istDateTime(endDate, shift.endTime) };
}

/** Punches that belong to this shift day: from 4h before start to 20h after it. */
export function punchWindow(date: string, shift: ShiftRules): { from: Date; to: Date } {
  const { start } = shiftBounds(date, shift);
  return {
    from: new Date(start.getTime() - 4 * 3600_000),
    to: new Date(start.getTime() + 20 * 3600_000),
  };
}

/**
 * A visit as instants. A full-day visit covers the whole shift (flexi: a full day's hours from the
 * earliest start), so it needs no punch and uses no late permission.
 */
export function visitBounds(date: string, shift: ShiftRules, v: Visit): { start: Date; end: Date } {
  if (v.fullDay) {
    const { start, end } = shiftBounds(date, shift);
    return { start, end: shift.latestStart ? new Date(start.getTime() + shift.fullDayMinutes * 60_000) : end };
  }
  return shiftBounds(date, { ...shift, startTime: v.from, endTime: v.to });
}

/** A day's status, plus the warehouse half-day overtime for a full day with a late enough out punch. */
export function evaluateDay(ctx: DayContext): DayResult {
  const r = evaluateDayStatus(ctx);
  const after = ctx.shift.otHalfDayAfter;
  const otHalfDay = !!after && r.status === "PRESENT" && !!r.lastOut && r.lastOut > istDateTime(ctx.date, after);
  return { ...r, otHalfDay };
}

function evaluateDayStatus(ctx: DayContext): Omit<DayResult, "otHalfDay"> {
  const { shift, date } = ctx;
  const { start, end } = shiftBounds(date, shift);
  const { from, to } = punchWindow(date, shift);

  let firstIn: Date | null = null;
  let lastOut: Date | null = null;

  if (ctx.manual) {
    const s = shiftBounds(date, { ...shift, startTime: ctx.manual.inTime, endTime: ctx.manual.outTime });
    firstIn = s.start;
    lastOut = s.end;
  } else {
    const inWindow = ctx.punches
      .filter((p) => p >= from && p < to)
      .sort((a, b) => a.getTime() - b.getTime());
    if (inWindow.length > 0) {
      firstIn = inWindow[0];
      // A second punch within 2 minutes of the first is a double-tap, not an out punch.
      const last = inWindow[inWindow.length - 1];
      lastOut = minutesBetween(firstIn, last) > 2 ? last : null;
    }
  }

  // Customer visits stretch the day: the day starts at the earliest of the first punch and any
  // visit start, and ends at the latest of the last punch and any visit end. So a salesperson who
  // goes straight to a customer in the morning, or leaves for one and does not come back to punch
  // out, still gets a full day.
  let visitMinutes = 0;
  if (ctx.visits?.length) {
    const points = [firstIn, lastOut].filter((p): p is Date => !!p);
    for (const v of ctx.visits) {
      const b = visitBounds(date, shift, v);
      visitMinutes += Math.max(0, minutesBetween(b.start, b.end));
      points.push(b.start, b.end);
    }
    points.sort((a, b) => a.getTime() - b.getTime());
    firstIn = points[0];
    lastOut = points[points.length - 1];
  }

  const workedMinutes = firstIn && lastOut ? Math.max(0, minutesBetween(firstIn, lastOut)) : 0;
  const base = { firstIn, lastOut, workedMinutes, leaveCode: null as string | null, permissionUsed: false, graceUsed: false, visitMinutes };

  // Non-working days: record any work done but never mark absent.
  if (ctx.isHoliday) return { ...base, status: "HOLIDAY", lateMinutes: 0, otMinutes: 0 };
  if (shift.weeklyOffs.includes(weekday(date)))
    return { ...base, status: "WEEKLY_OFF", lateMinutes: 0, otMinutes: 0 };
  if (ctx.leaveCode)
    return { ...base, status: "LEAVE", lateMinutes: 0, otMinutes: 0, leaveCode: ctx.leaveCode };

  // An approved half-day leave still pays its half on a day with no full record.
  const half = ctx.halfDayLeaveCode ?? null;
  if (!firstIn) return { ...base, status: "ABSENT", lateMinutes: 0, otMinutes: 0, leaveCode: half };
  if (!lastOut) return { ...base, status: "MISSED_PUNCH", lateMinutes: 0, otMinutes: 0, leaveCode: half };

  if (shift.latestStart) return evaluateFlexi(ctx, firstIn, lastOut, visitMinutes);

  const lateBy = minutesBetween(start, firstIn);
  const lateMinutes = lateBy > shift.graceMinutes ? lateBy : 0;
  const pastEnd = minutesBetween(end, lastOut);
  const otMinutes = pastEnd >= shift.otThresholdMinutes ? pastEnd : 0;

  let status: DayStatus = "ABSENT";
  if (workedMinutes >= shift.fullDayMinutes) status = "PRESENT";
  else if (workedMinutes >= shift.halfDayMinutes) status = "HALF_DAY";

  if (half) return { ...base, status: status === "ABSENT" ? "ABSENT" : "HALF_DAY", lateMinutes, otMinutes, leaveCode: half };
  return { ...base, status, lateMinutes, otMinutes };
}

/**
 * Flexi timing (Hi-Tech policy, section 3):
 * - The day runs fullDayMinutes from the first punch; a punch before startTime counts from startTime.
 * - First punch after latestStart is late. Up to permissionMinutes late uses one monthly permission;
 *   later than that is a half day.
 * - Leaving early: a shortfall up to graceMinutes is forgiven graceUsesPerMonth times a month;
 *   up to permissionMinutes uses a permission. One permission covers one day, late or early.
 * - With nothing left to cover it: halfDayMinutes worked = half day, less = absent.
 * - No overtime is counted.
 * - An approved half-day leave needs only halfDayMinutes worked that day.
 */
function evaluateFlexi(ctx: DayContext, firstIn: Date, lastOut: Date, visitMinutes: number): Omit<DayResult, "otHalfDay"> {
  const { shift, date } = ctx;
  const earliest = istDateTime(date, shift.startTime);
  const latest = istDateTime(date, shift.latestStart!);
  const start = firstIn < earliest ? earliest : firstIn;
  const worked = Math.max(0, minutesBetween(start, lastOut));
  const lateBy = Math.max(0, minutesBetween(latest, firstIn));
  const permMin = shift.permissionMinutes ?? 120;
  const permLeft = (shift.permissionsPerMonth ?? 2) - (ctx.permissionsUsed ?? 0) > 0;
  const graceLeft = (shift.graceUsesPerMonth ?? 3) - (ctx.graceUsed ?? 0) > 0;
  const base = {
    firstIn, lastOut, workedMinutes: worked, lateMinutes: lateBy, otMinutes: 0,
    leaveCode: null as string | null, permissionUsed: false, graceUsed: false, visitMinutes,
  };
  const partial = (): Omit<DayResult, "otHalfDay"> => ({ ...base, status: worked >= shift.halfDayMinutes ? "HALF_DAY" : "ABSENT" });

  if (ctx.halfDayLeaveCode) {
    return worked >= shift.halfDayMinutes
      ? { ...base, status: "HALF_DAY", leaveCode: ctx.halfDayLeaveCode }
      : { ...base, status: "ABSENT", leaveCode: ctx.halfDayLeaveCode };
  }

  // Fixed out time: short by however long before endTime the person left.
  const shortfall = shift.fixedEnd
    ? minutesBetween(lastOut, shiftBounds(date, shift).end)
    : shift.fullDayMinutes - worked;
  if (lateBy > permMin) return partial();
  if (lateBy > 0) {
    // Late within the permission window: one permission covers it if enough hours are worked.
    if (permLeft && shortfall <= permMin) return { ...base, status: "PRESENT", permissionUsed: true };
    return partial();
  }
  if (shortfall <= 0) return { ...base, status: "PRESENT" };
  if (shortfall <= shift.graceMinutes && graceLeft) return { ...base, status: "PRESENT", graceUsed: true };
  if (shortfall <= permMin && permLeft) return { ...base, status: "PRESENT", permissionUsed: true };
  return partial();
}
