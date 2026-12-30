// Rules of the onboarding checklist and policy sign-off. Pure functions, tested in tests/onboarding.test.ts.
import { addDays } from "./time";

export interface Audience { everyone: boolean; departmentIds: number[]; newOnly?: boolean }
export interface Person { departmentId: number | null; joinDate: string }
export interface Dates { openOn: string | null; newFrom: string | null; existingDue: string | null }

export const isNewJoiner = (p: Person, d: Dates) => d.newFrom !== null && p.joinDate >= d.newFrom;

/** A line set to "chosen departments" with none chosen applies to nobody, never to everybody. */
export function appliesTo(a: Audience, p: Person, d: Dates) {
  if (a.newOnly && !isNewJoiner(p, d)) return false;
  return a.everyone || (p.departmentId !== null && a.departmentIds.includes(p.departmentId));
}

const latest = (...ds: (string | null)[]) => ds.filter((x): x is string => x !== null).sort().at(-1)!;

/**
 * New joiners: `dueDays` after joining. Everyone else: the date HR set for existing staff.
 * Never sooner than `dueDays` after the line was added (or the policy published), so nothing new is overdue at once.
 */
export function dueDate(dueDays: number, addedOn: string, p: Person, d: Dates) {
  if (isNewJoiner(p, d) || !d.existingDue) return addDays(latest(p.joinDate, d.openOn, addedOn), dueDays);
  return addedOn > (d.openOn ?? addedOn) ? latest(d.existingDue, addDays(addedOn, dueDays)) : d.existingDue;
}

/** Days before a document runs out when the person may upload the new one. */
export const RENEW_DAYS = 30;

export type EntryState = "todo" | "again" | "checking" | "expired" | "expiring" | "done" | "waived";

export function itemState(a: { status: "PENDING" | "APPROVED" | "REJECTED" | "WAIVED"; expiresOn: string | null } | null, today: string): EntryState {
  if (!a) return "todo";
  if (a.status === "PENDING") return "checking";
  if (a.status === "REJECTED") return "again";
  if (a.status === "WAIVED") return "waived";
  if (a.expiresOn && a.expiresOn < today) return "expired";
  if (a.expiresOn && a.expiresOn <= addDays(today, RENEW_DAYS)) return "expiring";
  return "done";
}

/** Someone still has to act on it. "Expiring" is a heads-up, not yet open. */
export const isOpen = (s: EntryState) => s === "todo" || s === "again" || s === "expired";
/** The employee may send a (new) file. A checked document can't be swapped until it is about to run out. */
export const canUpload = (s: EntryState) => isOpen(s) || s === "checking" || s === "expiring";

export const MAX_FILES = 4;
export const MAX_TOTAL = 8 * 1024 * 1024;

/** What a file really is, from its first bytes. The name and type a phone sends can't be trusted. */
export function sniffFile(b: Uint8Array): "application/pdf" | "image/jpeg" | "image/png" | null {
  const starts = (...x: number[]) => b.length > x.length && x.every((v, i) => b[i] === v);
  if (starts(0x25, 0x50, 0x44, 0x46, 0x2d)) return "application/pdf";
  if (starts(0xff, 0xd8, 0xff)) return "image/jpeg";
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
  return null;
}

/** Blanks left for HR to fill in, written [[like this]]. A policy can't be published while any remain. */
export const blanksIn = (body: string) => [...body.matchAll(/\[\[([\s\S]*?)\]\]/g)].map((m) => m[1].trim());

export type PolicyBlock = { kind: "heading" | "text"; text: string } | { kind: "list"; items: string[] };

/** Policy text: "## " starts a heading, "- " a bullet, a blank line a new paragraph. */
export function policyBlocks(body: string): PolicyBlock[] {
  const out: PolicyBlock[] = [];
  let para = false;
  for (const raw of body.replace(/\r/g, "").split("\n")) {
    const line = raw.trim();
    const last = out.at(-1);
    if (!line) { para = false; continue; }
    if (line.startsWith("## ")) { out.push({ kind: "heading", text: line.slice(3).trim() }); para = false; }
    else if (line.startsWith("- ")) {
      if (last?.kind === "list") last.items.push(line.slice(2).trim());
      else out.push({ kind: "list", items: [line.slice(2).trim()] });
      para = false;
    } else if (para && last?.kind === "text") last.text += ` ${line}`;
    else { out.push({ kind: "text", text: line }); para = true; }
  }
  return out;
}

/** The name typed to sign must be the person's own; capitals, dots and extra spaces don't matter. */
export function sameName(typed: string, name: string) {
  const n = (s: string) => s.toLowerCase().replace(/[.\s]+/g, " ").trim();
  return n(typed) !== "" && n(typed) === n(name);
}
