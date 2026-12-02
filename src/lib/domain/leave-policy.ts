// Hi-Tech leave policy (confirmed 1 Dec 2026). Pure functions, no database access.
//
// - Leave year: 1 April to 31 March.
// - Probation (6 months from joining): 1 day of probation leave per completed month.
// - Confirmed: 12 days PL (1 day on the 1st of each month, from the month after confirmation)
//   and 8 days SL/CL on 1 April (pro-rata in the year of confirmation).
// - On confirmation, unused probation leave moves into PL.
// - 31 March: up to 12 unused PL days are encashed in April salary, the rest lapses; SL/CL lapses.
// - At most 2 leave days a month, plus days not used in earlier months of the leave year.
// - Comp-off: 0.5 or 1 day for approved Sunday/holiday work, lapses after 60 days.
import { addDays, weekday } from "./time";

/** Credits and limits start from the month the policy went live (no back-dated credits). */
export const POLICY_START_MONTH = "2026-12";

export const CODES = {
  probation: "PROB",
  pl: "PL",
  slcl: "SLCL",
  compOff: "CO",
  maternity: "ML",
  lwp: "LWP",
} as const;

/** Leave types that count toward the 2-days-a-month limit. */
export const MONTHLY_LIMITED = new Set<string>([CODES.probation, CODES.pl, CODES.slcl]);
/** Leave types whose balance is tracked in the ledger (apply is checked against it). */
export const BALANCE_TRACKED = new Set<string>([CODES.probation, CODES.pl, CODES.slcl, CODES.compOff]);

export const MONTHLY_LIMIT_DAYS = 2;
export const PL_PER_MONTH = 1;
export const SLCL_PER_YEAR = 8;
export const PL_ENCASH_MAX = 12;
export const SLCL_MAX_STRETCH = 3;
export const COMP_OFF_VALID_DAYS = 60;
export const REGULARISE_WITHIN_WORKING_DAYS = 3;
export const REGULARISE_PER_MONTH = 3;

/** "YYYY-MM-DD" + n months, clamped to the month's last day. */
export function addMonths(date: string, n: number): string {
  const [y, m, d] = date.split("-").map(Number);
  const total = y * 12 + (m - 1) + n;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  return `${ny}-${String(nm).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`;
}

/** "YYYY-MM" + n months. */
export function addMonthKey(month: string, n: number): string {
  return addMonths(`${month}-01`, n).slice(0, 7);
}

/** Whole months from a to b ("YYYY-MM"), inclusive of both ends. 0 if b is before a. */
export function monthsInclusive(a: string, b: string): number {
  const [ay, am] = a.split("-").map(Number);
  const [by, bm] = b.split("-").map(Number);
  return Math.max(0, (by - ay) * 12 + (bm - am) + 1);
}

const maxMonth = (...ms: string[]) => ms.reduce((a, b) => (b > a ? b : a));

/** First month ("YYYY-MM") of the April-March leave year that contains the date. */
export function leaveYearStartMonth(date: string): string {
  const y = Number(date.slice(0, 4));
  const m = Number(date.slice(5, 7));
  return `${m >= 4 ? y : y - 1}-04`;
}

/** "FY2026-27" for any date from 1 Apr 2026 to 31 Mar 2027. */
export function leaveYearLabel(date: string): string {
  const y = Number(leaveYearStartMonth(date).slice(0, 4));
  return `FY${y}-${String((y + 1) % 100).padStart(2, "0")}`;
}

export const roundHalf = (n: number) => Math.round(n * 2) / 2;

export interface EmployeeTerms {
  joinDate: string; // "YYYY-MM-DD"
  probationMonths: number;
}

/** Date probation ends and the employee is confirmed. */
export function confirmationDate(e: EmployeeTerms): string {
  return addMonths(e.joinDate, e.probationMonths);
}

/** First month PL is credited: the month after confirmation (or the confirmation month if it is the 1st). */
export function plStartMonth(e: EmployeeTerms): string {
  const c = confirmationDate(e);
  return c.endsWith("-01") ? c.slice(0, 7) : addMonthKey(c.slice(0, 7), 1);
}

export interface Credit {
  code: string;
  days: number;
  /** Unique per employee and type; used to make crediting idempotent. */
  reason: string;
}

/**
 * Every credit that should exist for this employee as of `today`, for the current period only
 * (probation months completed, this month's PL, this leave year's SL/CL). Crediting is idempotent
 * by reason, so this can run every day.
 */
export function creditsDue(e: EmployeeTerms, today: string): Credit[] {
  const out: Credit[] = [];
  const policyStart = `${POLICY_START_MONTH}-01`;
  const confirm = confirmationDate(e);

  // Probation: 1 day at the end of each completed month of probation.
  for (let k = 1; k <= e.probationMonths; k++) {
    const due = addMonths(e.joinDate, k);
    if (due > today) break;
    if (due >= policyStart) out.push({ code: CODES.probation, days: 1, reason: `Probation leave, month ${k}` });
  }

  const month = today.slice(0, 7);
  const plStart = maxMonth(plStartMonth(e), POLICY_START_MONTH);

  // PL: 1 day on the 1st of each month once confirmed.
  if (month >= plStart) out.push({ code: CODES.pl, days: PL_PER_MONTH, reason: `PL credit ${month}` });

  // SL/CL: 8 days at the start of the leave year, pro-rata from the first PL month.
  const yearStart = leaveYearStartMonth(today);
  const slclFrom = maxMonth(yearStart, plStart);
  const yearEnd = addMonthKey(yearStart, 11);
  if (month >= slclFrom && slclFrom <= yearEnd) {
    const days = roundHalf((SLCL_PER_YEAR * monthsInclusive(slclFrom, yearEnd)) / 12);
    if (days > 0) out.push({ code: CODES.slcl, days, reason: `SL/CL credit ${leaveYearLabel(today)}` });
  }
  return out;
}

/** True once the employee is confirmed, so probation leave should move into PL. */
export function isConfirmed(e: EmployeeTerms, today: string): boolean {
  return confirmationDate(e) <= today;
}

/** Year-end split of unused PL: up to 12 days encashed, the rest lapses. */
export function plYearEnd(balance: number): { encash: number; lapse: number } {
  const b = Math.max(0, balance);
  const encash = Math.min(b, PL_ENCASH_MAX);
  return { encash, lapse: Math.round((b - encash) * 100) / 100 };
}

/** Comp-off earned from hours worked on a Sunday or holiday. */
export function compOffDays(workedMinutes: number, halfDayMinutes = 255, fullDayMinutes = 390): number {
  if (workedMinutes >= fullDayMinutes) return 1;
  if (workedMinutes >= halfDayMinutes) return 0.5;
  return 0;
}

/**
 * Comp-off to expire now. Leave is used oldest credit first, so whatever balance exceeds the
 * credits still in date belongs to expired credits.
 */
export function compOffToExpire(balance: number, unexpiredCredits: number): number {
  return Math.max(0, Math.round((balance - unexpiredCredits) * 100) / 100);
}

/** Working days (Mon-Sat, not holidays) strictly after `from` up to and including `to`. */
export function workingDaysBetween(from: string, to: string, holidays: Set<string> = new Set()): number {
  let n = 0;
  for (let d = addDays(from, 1); d <= to; d = addDays(d, 1)) {
    if (weekday(d) === 0 || holidays.has(d)) continue;
    n++;
  }
  return n;
}

/** Minimum notice for planned leave of this many days, as [count, unit]. */
export function requiredNotice(days: number): { count: number; working: boolean } {
  if (days <= 2) return { count: 3, working: true };
  if (days <= 5) return { count: 7, working: false };
  return { count: 15, working: false };
}

/** Whether a planned leave starting `from`, applied on `today`, meets the notice rule. */
export function meetsNotice(days: number, today: string, from: string, holidays: Set<string> = new Set()): boolean {
  const need = requiredNotice(days);
  if (need.working) return workingDaysBetween(today, from, holidays) >= need.count;
  let calendar = 0;
  for (let d = today; d < from; d = addDays(d, 1)) calendar++;
  return calendar >= need.count;
}

/**
 * Leave days still allowed in `month` under the monthly limit: 2 days for each month of the
 * leave year so far (from the later of 1 April, the policy start and the joining month),
 * minus days already taken or requested in the leave year up to and including this month.
 */
export function monthlyAllowance(month: string, joinDate: string, takenSoFar: number): number {
  const from = maxMonth(leaveYearStartMonth(`${month}-01`), POLICY_START_MONTH, joinDate.slice(0, 7));
  return Math.max(0, MONTHLY_LIMIT_DAYS * monthsInclusive(from, month) - takenSoFar);
}

/** Group chargeable leave dates by month: { "2027-01": 2, ... }. */
export function daysByMonth(dates: string[], perDay = 1): Record<string, number> {
  const out: Record<string, number> = {};
  for (const d of dates) out[d.slice(0, 7)] = (out[d.slice(0, 7)] ?? 0) + perDay;
  return out;
}
