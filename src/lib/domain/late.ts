import { istDateTime, minutesBetween } from "./time";

/** Minutes after the latest on-time start (flexi) or shift start plus grace; 0 if on time or not in. */
export function minutesLate(date: string, firstIn: Date | null, shift: { startTime: string; latestStart: string | null; graceMinutes: number }) {
  if (!firstIn) return 0;
  const limit = shift.latestStart ? istDateTime(date, shift.latestStart) : new Date(istDateTime(date, shift.startTime).getTime() + shift.graceMinutes * 60_000);
  return Math.max(0, minutesBetween(limit, firstIn));
}
