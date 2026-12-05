// Rules for recording a customer visit (on duty, out of the office). Pure, so they are easy to test.
import { addDays } from "./time";
import { REGULARISE_WITHIN_WORKING_DAYS, workingDaysBetween } from "./leave-policy";

/** Visits can be entered up to this many days ahead. */
export const VISIT_DAYS_AHEAD = 60;

export interface VisitInput {
  date: string;
  fullDay: boolean;
  from?: string;
  to?: string;
  customer: string;
  purpose: string;
}

export type VisitProblem = "invalid" | "times" | "late" | "ahead" | null;

/**
 * Checks a visit as typed. Employees must record a past visit within 3 working days (the same
 * window as punch corrections); HR can enter any past date.
 */
export function checkVisit(v: VisitInput, today: string, opts: { byAdmin: boolean; holidays?: Set<string> }): VisitProblem {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v.date) || !v.customer.trim() || !v.purpose.trim()) return "invalid";
  if (!v.fullDay) {
    const ok = (t?: string) => !!t && /^\d{2}:\d{2}$/.test(t);
    if (!ok(v.from) || !ok(v.to) || v.to! <= v.from!) return "times";
  }
  if (v.date > addDays(today, VISIT_DAYS_AHEAD)) return "ahead";
  if (!opts.byAdmin && v.date < today && workingDaysBetween(v.date, today, opts.holidays) > REGULARISE_WITHIN_WORKING_DAYS) return "late";
  return null;
}

/** "Whole day" or "2:00 pm – 6:00 pm" style text for lists. */
export function visitTimeLabel(v: { fullDay: boolean; fromTime: string | null; toTime: string | null }): string {
  if (v.fullDay) return "Whole day";
  return `${v.fromTime ?? "?"} – ${v.toTime ?? "?"}`;
}
