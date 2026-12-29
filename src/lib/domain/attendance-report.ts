// The monthly attendance report: which days need a look, and until when last month can be corrected.
// Pure functions, no database access.
import type { DayStatus } from "./attendance";
import { addMonthKey, REGULARISE_WITHIN_WORKING_DAYS, workingDaysBetween } from "./leave-policy";

/** Reports go out on the 1st, from this time (IST). */
export const REPORT_AT = "09:00";
/** Last month can be corrected until the end of this day; the reminder goes out that morning. */
export const CORRECTIONS_UNTIL_DAY = 3;

const dayOfMonth = (date: string) => Number(date.slice(8, 10));

/** The month being checked today ("YYYY-MM"), or null outside the 1st to the 3rd. */
export function monthBeingChecked(today: string): string | null {
  return dayOfMonth(today) <= CORRECTIONS_UNTIL_DAY ? addMonthKey(today.slice(0, 7), -1) : null;
}

/** Last day ("YYYY-MM-DD") to correct a month. */
export function correctionDeadline(month: string): string {
  return `${addMonthKey(month, 1)}-${String(CORRECTIONS_UNTIL_DAY).padStart(2, "0")}`;
}

/** Whether a past date can still be corrected: within 3 working days, or last month until the 3rd. */
export function withinCorrectionTime(date: string, today: string, holidays?: Set<string>): boolean {
  return date.slice(0, 7) === monthBeingChecked(today) || workingDaysBetween(date, today, holidays) <= REGULARISE_WITHIN_WORKING_DAYS;
}

export interface ReportDay {
  status: DayStatus;
  leaveCode: string | null;
  lateMinutes: number;
  permissionUsed: boolean;
}

/** What to look at on this day, in plain words, or null if nothing stands out. */
export function dayIssue(d: ReportDay): string | null {
  const late = d.lateMinutes > 0 ? `${d.lateMinutes} min late${d.permissionUsed ? ", permission used" : ""}` : null;
  if (d.status === "MISSED_PUNCH") return "Missed punch, counts as unpaid";
  if (d.status === "ABSENT") return "Absent, counts as unpaid";
  // Half a day worked plus half a day of leave is a full, settled day.
  if (d.status === "HALF_DAY" && !d.leaveCode) return late ? `Half day, ${late}` : "Half day";
  return late;
}
