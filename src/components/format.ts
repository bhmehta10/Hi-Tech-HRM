import { istDateString, istTimeString } from "@/lib/domain/time";

export const fmtTime = (d: Date | null) => (d ? istTimeString(d) : "–");
export const fmtDate = (d: Date) => d.toISOString().slice(0, 10);
export const fmtHours = (min: number) => (min ? `${Math.floor(min / 60)}h ${min % 60}m` : "–");
export const thisMonth = () => istDateString(new Date()).slice(0, 7);
export const isMonth = (s: unknown): s is string => typeof s === "string" && /^\d{4}-\d{2}$/.test(s);

const asUtc = (d: Date | string) => (typeof d === "string" ? new Date(`${d.slice(0, 10)}T00:00:00Z`) : d);
/** Date-only values are stored at UTC midnight, so format them in UTC. "Mon, 30 Nov" */
export const fmtDay = (d: Date | string) =>
  asUtc(d).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
/** "30 Nov 2026" */
export const fmtDayYear = (d: Date | string) =>
  asUtc(d).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
/** "Monday, 30 November 2026" */
export const fmtLong = (d: Date | string) =>
  asUtc(d).toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
/** "November 2026" from "2026-11" */
export const fmtMonth = (m: string) =>
  new Date(`${m}-01T00:00:00Z`).toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });
/** A timestamp shown in IST, e.g. "30 Nov, 5:12 pm" */
export const fmtStamp = (d: Date) =>
  d.toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
