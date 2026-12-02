import { prisma } from "./db";

/**
 * Devices that knocked with a serial number the server does not know, newest first.
 * Kept in memory only (cleared on restart). Shown on the Setup page so a typo in the
 * registered serial is easy to spot when a device stays "Offline".
 */
const unknownAttempts = new Map<string, { at: Date; ip: string | null; count: number }>();

export function recentUnknownDevices() {
  return [...unknownAttempts.entries()]
    .map(([serial, v]) => ({ serial, ...v }))
    .sort((a, b) => b.at.getTime() - a.at.getTime());
}

function noteUnknown(serial: string, req?: Request) {
  const ip = req?.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null;
  const prev = unknownAttempts.get(serial);
  unknownAttempts.set(serial, { at: new Date(), ip, count: (prev?.count ?? 0) + 1 });
  if (unknownAttempts.size > 20) {
    const oldest = recentUnknownDevices().at(-1);
    if (oldest) unknownAttempts.delete(oldest.serial);
  }
  if (!prev) console.warn(`[iclock] unknown device serial "${serial}" from ${ip ?? "?"}`);
}

/**
 * Known devices only, so strangers cannot post punches. Add a device's serial
 * number on the Devices page, or set DEVICE_AUTO_REGISTER=true while installing.
 * Serials are matched ignoring case and spaces, since they are typed in by hand.
 */
export async function authoriseDevice(rawSerial: string | null, req?: Request) {
  const serial = rawSerial?.trim();
  if (!serial) return null;
  const existing = await prisma.device.findFirst({
    where: { serial: { equals: serial, mode: "insensitive" } },
  });
  if (existing) {
    return prisma.device.update({ where: { id: existing.id }, data: { lastSeenAt: new Date() } });
  }
  if (process.env.DEVICE_AUTO_REGISTER === "true") {
    return prisma.device.create({ data: { serial, name: `Auto ${serial}`, lastSeenAt: new Date() } });
  }
  noteUnknown(serial, req);
  return null;
}

export function text(body: string, status = 200) {
  return new Response(body, { status, headers: { "Content-Type": "text/plain" } });
}
