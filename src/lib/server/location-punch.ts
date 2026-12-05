// Phone punches for staff who work away from the fingerprint machine (e.g. the warehouse).
// The time is the server's clock, never the phone's, and the punch is kept only when the
// phone reports a position inside an active work site's radius.
import { prisma } from "./db";
import { audit } from "./audit";
import { isMonthLocked, reprocessFrom } from "./attendance-service";
import { checkLocation, PHONE_SERIAL, phoneUserId, REPEAT_PUNCH_MINUTES, type Position } from "../domain/geo";
import { istDateString } from "../domain/time";

export type PhonePunchResult =
  | { ok: true; time: string; site: string; distanceM: number; repeat?: boolean }
  | { ok: false; reason: "not-allowed" | "no-sites" | "bad-position" | "inaccurate" | "too-far" | "locked"; site?: string; distanceM?: number };

export async function canPunchByLocation(employeeId: number): Promise<boolean> {
  const e = await prisma.employee.findUnique({ where: { id: employeeId }, select: { locationPunch: true, active: true } });
  return !!e?.active && e.locationPunch;
}

/** Today's phone punches for one person, oldest first. */
export function todaysPhonePunches(employeeId: number, from: Date) {
  return prisma.rawPunch.findMany({
    where: { employeeId, source: "location", punchTime: { gte: from } },
    orderBy: { punchTime: "asc" },
    select: { punchTime: true, siteName: true },
  });
}

export async function recordPhonePunch(employeeId: number, pos: Position, now = new Date()): Promise<PhonePunchResult> {
  if (!(await canPunchByLocation(employeeId))) return { ok: false, reason: "not-allowed" };
  const today = istDateString(now);
  if (await isMonthLocked(today)) return { ok: false, reason: "locked" };

  const sites = await prisma.workSite.findMany({ where: { active: true } });
  const check = checkLocation(pos, sites);
  if (!check.ok) {
    // Kept so HR can see refused tries. Only the distance is kept, not where the person was.
    await audit(employeeId, "phone-punch-refused", "RawPunch", undefined, {
      reason: check.reason, site: check.site?.name ?? null, distanceM: check.distanceM ?? null,
      accuracyM: Number.isFinite(pos.accuracyM) ? Math.round(pos.accuracyM) : null,
    });
    return { ok: false, reason: check.reason, site: check.site?.name, distanceM: check.distanceM };
  }

  const time = now.toISOString();
  // A double tap is one punch.
  const recent = await prisma.rawPunch.findFirst({
    where: { employeeId, source: "location", punchTime: { gte: new Date(now.getTime() - REPEAT_PUNCH_MINUTES * 60_000) } },
  });
  if (recent) return { ok: true, time: recent.punchTime.toISOString(), site: recent.siteName ?? check.site.name, distanceM: recent.distanceM ?? check.distanceM, repeat: true };

  await prisma.rawPunch.create({
    data: {
      deviceSerial: PHONE_SERIAL,
      deviceUserId: phoneUserId(employeeId),
      punchTime: now,
      source: "location",
      employeeId,
      latitude: pos.latitude,
      longitude: pos.longitude,
      accuracyM: Math.round(pos.accuracyM),
      distanceM: check.distanceM,
      siteName: check.site.name,
    },
  });
  await reprocessFrom(today);
  return { ok: true, time, site: check.site.name, distanceM: check.distanceM };
}
