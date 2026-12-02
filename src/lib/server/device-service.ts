import { prisma } from "./db";

/**
 * Devices that knocked with a serial number the server does not know, newest first.
 * Kept in memory only (cleared on restart). Shown on the Setup page so a typo in the
 * registered serial is easy to spot when a device stays "Offline".
 */
type Store = {
  unknown: Map<string, { at: Date; ip: string | null; count: number }>;
  hits: DeviceHit[];
};
export type DeviceHit = { at: Date; method: string; path: string; serial: string | null; ip: string | null; result: string };
// On globalThis so route handlers and pages share one copy inside the server process.
const g = globalThis as unknown as { __hrmDeviceStore?: Store };
const store: Store = (g.__hrmDeviceStore ??= { unknown: new Map(), hits: [] });
const unknownAttempts = store.unknown;

function clientIp(req?: Request) {
  return req?.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null;
}

/** Every request a machine makes to /iclock, newest first (last 50, memory only). */
export function recentDeviceHits(): DeviceHit[] {
  return [...store.hits].reverse();
}

export function logDeviceHit(req: Request, result: string) {
  const url = new URL(req.url);
  store.hits.push({
    at: new Date(),
    method: req.method,
    path: url.pathname + (url.searchParams.get("table") ? `?table=${url.searchParams.get("table")}` : ""),
    serial: url.searchParams.get("SN"),
    ip: clientIp(req),
    result,
  });
  if (store.hits.length > 50) store.hits.shift();
}

/** Adds detail (e.g. how many punches were stored) to the newest log entry. */
export function noteDeviceHitDetail(detail: string) {
  const last = store.hits.at(-1);
  if (last) last.result = `${last.result} · ${detail}`;
}

export function recentUnknownDevices() {
  return [...unknownAttempts.entries()]
    .map(([serial, v]) => ({ serial, ...v }))
    .sort((a, b) => b.at.getTime() - a.at.getTime());
}

function noteUnknown(serial: string, req?: Request) {
  const ip = clientIp(req);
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
  if (!serial) {
    if (req) logDeviceHit(req, "Refused: no serial (SN) sent");
    return null;
  }
  const existing = await prisma.device.findFirst({
    where: { serial: { equals: serial, mode: "insensitive" } },
  });
  if (existing) {
    if (req) logDeviceHit(req, "OK");
    return prisma.device.update({ where: { id: existing.id }, data: { lastSeenAt: new Date() } });
  }
  if (process.env.DEVICE_AUTO_REGISTER === "true") {
    if (req) logDeviceHit(req, "OK (new device added)");
    return prisma.device.create({ data: { serial, name: `Auto ${serial}`, lastSeenAt: new Date() } });
  }
  if (req) logDeviceHit(req, "Refused: serial not registered");
  noteUnknown(serial, req);
  return null;
}

export function text(body: string, status = 200) {
  return new Response(body, { status, headers: { "Content-Type": "text/plain" } });
}
