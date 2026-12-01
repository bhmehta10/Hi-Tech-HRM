// Leave day counting: weekly offs and holidays inside the range are never charged
// (the policy has no sandwich rule).
import { addDays, weekday } from "./time";

/** The dates in the range that count as leave. */
export function chargeableLeaveDates(
  from: string,
  to: string,
  weeklyOffs: number[],
  holidays: Set<string>,
): string[] {
  const out: string[] = [];
  if (to < from) return out;
  for (let d = from; d <= to; d = addDays(d, 1)) {
    if (weeklyOffs.includes(weekday(d)) || holidays.has(d)) continue;
    out.push(d);
  }
  return out;
}

export function chargeableLeaveDays(
  from: string,
  to: string,
  weeklyOffs: number[],
  holidays: Set<string>,
): number {
  return chargeableLeaveDates(from, to, weeklyOffs, holidays).length;
}
