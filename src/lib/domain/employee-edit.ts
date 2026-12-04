// Pure rules for correcting one employee's details on the Edit screen.
import { addDays } from "./time";

/** First day of the month before the month of `date` ("2026-12-04" -> "2026-11-01"). */
export function previousMonthStart(date: string): string {
  const [y, m] = date.split("-").map(Number);
  const total = y * 12 + (m - 1) - 1;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, "0")}-01`;
}

export interface JoinDatePlan {
  /** Attendance days before this date are cleared (only in months that are not locked). */
  clearBefore: string | null;
  /** Days to work out again so the person shows from their new joining date. */
  reprocess: { from: string; to: string } | null;
  /** "earlier" or "later" than before; null when unchanged. */
  direction: "earlier" | "later" | null;
}

/**
 * What a corrected joining date means for attendance:
 * - Moved later: days before the new date are not working days for this person, so their
 *   attendance rows there are removed (otherwise they would show as absent).
 * - Moved earlier: the days between the new and the old date are worked out from the machine
 *   punches. Only last month and this month are re-run; older months have no punches on this
 *   server and are usually locked already.
 * Leave is handled by the daily leave run, which follows the joining date by itself.
 */
export function planJoinDateChange(oldJoin: string, newJoin: string, today: string): JoinDatePlan {
  if (oldJoin === newJoin) return { clearBefore: null, reprocess: null, direction: null };
  if (newJoin > oldJoin) return { clearBefore: newJoin, reprocess: null, direction: "later" };
  const from = newJoin > previousMonthStart(today) ? newJoin : previousMonthStart(today);
  const lastOld = addDays(oldJoin, -1);
  const to = lastOld < today ? lastOld : today;
  return { clearBefore: null, reprocess: from <= to ? { from, to } : null, direction: "earlier" };
}

/** Field-by-field list of what changed, for the audit log and the "saved" message. */
export function changedFields<T extends Record<string, unknown>>(before: T, after: Partial<T>): (keyof T)[] {
  return (Object.keys(after) as (keyof T)[]).filter((k) => (before[k] ?? null) !== (after[k] ?? null));
}
