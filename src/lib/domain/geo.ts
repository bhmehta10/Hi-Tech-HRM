// Phone (location) punches: is the person standing at a work site?
// Pure functions, no database, so the rules are easy to test.

export interface Site {
  name: string;
  latitude: number;
  longitude: number;
  radiusM: number;
}

export interface Position {
  latitude: number;
  longitude: number;
  /** How sure the phone is, in metres (smaller is better) */
  accuracyM: number;
}

/** A phone that is less sure than this (indoors, GPS off) is asked to try again in the open. */
export const MAX_ACCURACY_M = 150;
/** Two taps within this many minutes count as one punch. */
export const REPEAT_PUNCH_MINUTES = 2;
/** Phone punch rows use this in place of a machine serial number. */
export const PHONE_SERIAL = "PHONE";
export const phoneUserId = (employeeId: number) => `emp-${employeeId}`;

/** Straight-line distance in metres between two points (haversine). */
export function distanceM(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }): number {
  const R = 6_371_000;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.latitude - a.latitude);
  const dLng = rad(b.longitude - a.longitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export type LocationCheck =
  | { ok: true; site: Site; distanceM: number }
  | { ok: false; reason: "no-sites" | "bad-position" | "inaccurate" | "too-far"; site?: Site; distanceM?: number };

/** Accepts the punch when the phone is inside the nearest active site's radius. */
export function checkLocation(pos: Position, sites: Site[]): LocationCheck {
  if (sites.length === 0) return { ok: false, reason: "no-sites" };
  if (!isValidLatLng(pos.latitude, pos.longitude) || !Number.isFinite(pos.accuracyM) || pos.accuracyM < 0)
    return { ok: false, reason: "bad-position" };
  const nearest = sites
    .map((site) => ({ site, distanceM: Math.round(distanceM(pos, site)) }))
    .sort((a, b) => a.distanceM - b.distanceM)[0];
  // Clearly away even allowing for a fuzzy reading: too far. Fuzzy and maybe close: try again.
  if (nearest.distanceM - pos.accuracyM > nearest.site.radiusM) return { ok: false, reason: "too-far", ...nearest };
  if (pos.accuracyM > MAX_ACCURACY_M) return { ok: false, reason: "inaccurate", ...nearest };
  if (nearest.distanceM > nearest.site.radiusM) return { ok: false, reason: "too-far", ...nearest };
  return { ok: true, ...nearest };
}

export function isValidLatLng(lat: number, lng: number): boolean {
  return Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(lat === 0 && lng === 0);
}

/**
 * Reads coordinates typed or pasted by HR: "19.0760, 72.8777", "19.0760 72.8777",
 * or a Google Maps link containing "@19.0760,72.8777" or "?q=19.0760,72.8777".
 */
export function parseCoordinates(text: string): { latitude: number; longitude: number } | null {
  const t = text.trim();
  const m =
    t.match(/@(-?\d{1,2}(?:\.\d+)?),\s*(-?\d{1,3}(?:\.\d+)?)/) ??
    t.match(/[?&](?:q|query|ll)=(-?\d{1,2}(?:\.\d+)?)(?:,|%2C)\s*(-?\d{1,3}(?:\.\d+)?)/i) ??
    t.match(/^(-?\d{1,2}(?:\.\d+)?)\s*[,\s]\s*(-?\d{1,3}(?:\.\d+)?)$/);
  if (!m) return null;
  const latitude = Number(m[1]), longitude = Number(m[2]);
  return isValidLatLng(latitude, longitude) ? { latitude, longitude } : null;
}

/** Plain-words distance for messages: "80 m" or "2.3 km". */
export function fmtDistance(m: number): string {
  return m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(1)} km`;
}
