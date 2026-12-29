// Who gets told what by email. Every function here is best-effort: if email is not set up,
// or a person has no email address, nothing is sent and the HRM carries on as before.
import { prisma } from "./db";
import { companyProfile } from "./company";
import { mailConfigured, portalUrl, sendMail } from "./mail";
import { addDays, dateOnly, istDateString, istTimeString, monthDates } from "../domain/time";
import { minutesLate } from "../domain/late";
import { fmtDate, fmtDay, fmtHours } from "../../components/format";

export type RequestKind = "leave" | "punch" | "compoff";

const KIND_LABEL: Record<RequestKind, string> = { leave: "Leave request", punch: "Punch correction", compoff: "Comp-off claim" };

export async function enabled() {
  const p = await companyProfile();
  return mailConfigured(p) && p.alertsOn ? p : null;
}

/** Everyone who can approve this person's requests: all HR admins and their own manager (never themselves). */
async function approverEmails(employeeId: number) {
  const emp = await prisma.employee.findUnique({ where: { id: employeeId }, include: { manager: true } });
  const admins = await prisma.employee.findMany({ where: { role: "ADMIN", active: true, id: { not: employeeId }, email: { not: null } } });
  const list = admins.map((a) => a.email!);
  if (emp?.manager?.active && emp.manager.email && emp.manager.id !== employeeId) list.push(emp.manager.email);
  return [...new Set(list)];
}

export function sign(name: string) {
  return `\n\n— ${name} HRM\n${portalUrl()}`;
}

async function describe(kind: RequestKind, id: number) {
  if (kind === "leave") {
    const r = await prisma.leaveRequest.findUnique({ where: { id }, include: { employee: true, leaveType: true } });
    if (!r) return null;
    const when = fmtDate(r.fromDate) === fmtDate(r.toDate) ? fmtDay(r.fromDate) : `${fmtDay(r.fromDate)} to ${fmtDay(r.toDate)}`;
    const flags = r.flags.length ? `\nPolicy notes: ${r.flags.join(", ")}` : "";
    return { employee: r.employee, summary: `${r.leaveType.name}, ${when} (${Number(r.days)} day${Number(r.days) === 1 ? "" : "s"})\nReason: ${r.reason}${flags}` };
  }
  if (kind === "punch") {
    const r = await prisma.regularisation.findUnique({ where: { id }, include: { employee: true } });
    if (!r) return null;
    return { employee: r.employee, summary: `${fmtDay(r.date)}: in ${r.inTime}, out ${r.outTime}\nReason: ${r.reason}` };
  }
  const r = await prisma.compOffClaim.findUnique({ where: { id }, include: { employee: true } });
  if (!r) return null;
  return { employee: r.employee, summary: `Worked on ${fmtDay(r.date)} for ${Number(r.days)} day comp-off\nWork done: ${r.reason}` };
}

/** A new request: tell the people who can approve it. */
export async function notifyRequest(kind: RequestKind, id: number) {
  try {
    const p = await enabled();
    if (!p) return;
    const d = await describe(kind, id);
    if (!d) return;
    const to = await approverEmails(d.employee.id);
    if (to.length === 0) return;
    await sendMail({
      to,
      subject: `${KIND_LABEL[kind]} from ${d.employee.name}`,
      text: `${d.employee.name} has sent a ${KIND_LABEL[kind].toLowerCase()}:\n\n${d.summary}\n\nApprove or reject it here: ${portalUrl("/approvals")}${sign(p.name)}`,
    }, p);
  } catch (e) {
    console.error("[notify]", e);
  }
}

/** A request was approved or rejected: tell the person who asked. */
export async function notifyDecision(kind: RequestKind, id: number, approved: boolean, approverName: string) {
  try {
    const p = await enabled();
    if (!p) return;
    const d = await describe(kind, id);
    if (!d?.employee.email) return;
    const word = approved ? "approved" : "not approved";
    await sendMail({
      to: d.employee.email,
      subject: `Your ${KIND_LABEL[kind].toLowerCase()} was ${word}`,
      text: `Hello ${d.employee.name.split(" ")[0]},\n\n${approverName} has ${word} your ${KIND_LABEL[kind].toLowerCase()}:\n\n${d.summary}\n\nSee it in the HRM: ${portalUrl(kind === "punch" ? "/attendance" : "/leave")}${sign(p.name)}`,
    }, p);
  } catch (e) {
    console.error("[notify]", e);
  }
}

/** Days with a missed punch that nobody has asked to correct yet, per employee. */
export async function openMissedPunches(from: string, to: string) {
  const days = await prisma.attendanceDay.findMany({
    where: { status: "MISSED_PUNCH", date: { gte: dateOnly(from), lte: dateOnly(to) }, employee: { active: true } },
    include: { employee: true },
    orderBy: [{ employeeId: "asc" }, { date: "asc" }],
  });
  const pending = await prisma.regularisation.findMany({
    where: { status: "PENDING", date: { gte: dateOnly(from), lte: dateOnly(to) } }, select: { employeeId: true, date: true },
  });
  const asked = new Set(pending.map((r) => `${r.employeeId}|${fmtDate(r.date)}`));
  const byEmp = new Map<number, { employee: (typeof days)[number]["employee"]; dates: string[] }>();
  for (const d of days) {
    if (asked.has(`${d.employeeId}|${fmtDate(d.date)}`)) continue;
    const e = byEmp.get(d.employeeId) ?? { employee: d.employee, dates: [] };
    e.dates.push(fmtDate(d.date));
    byEmp.set(d.employeeId, e);
  }
  return [...byEmp.values()];
}

/** Email each person a list of their uncorrected missed punches. Returns who was emailed and who has no email. */
export async function remindMissedPunches(from: string, to: string) {
  const p = await companyProfile();
  const open = await openMissedPunches(from, to);
  const sent: string[] = [];
  const noEmail: string[] = [];
  const failed: string[] = [];
  if (!mailConfigured(p)) return { sent, noEmail: open.map((o) => o.employee.name), failed, notSetUp: true };
  for (const { employee, dates } of open) {
    if (!employee.email) { noEmail.push(employee.name); continue; }
    const r = await sendMail({
      to: employee.email,
      subject: dates.length === 1 ? `Missed punch on ${fmtDay(dates[0])}` : `${dates.length} missed punches to correct`,
      text: `Hello ${employee.name.split(" ")[0]},\n\nThe fingerprint machine has only one punch for you on:\n\n${dates.map((d) => `  • ${fmtDay(d)}`).join("\n")}\n\nThese days count as unpaid until they are corrected. Please send the correct in and out times here: ${portalUrl("/attendance")}${sign(p.name)}`,
    }, p);
    (r.ok ? sent : failed).push(employee.name);
  }
  return { sent, noEmail, failed, notSetUp: false };
}

const OFF = new Set(["WEEKLY_OFF", "HOLIDAY"]);

/** The most recent day before `today` that was a working day for anyone (skips Sundays and holidays). */
async function lastWorkingDay(today: string) {
  for (let i = 1; i <= 7; i++) {
    const d = addDays(today, -i);
    const rows = await prisma.attendanceDay.findMany({ where: { date: dateOnly(d) }, select: { status: true } });
    if (rows.some((r) => !OFF.has(r.status))) return d;
  }
  return null;
}

/**
 * Morning summary for HR admins, once a working day after the latest flexi start:
 * who is not in yet, who came late, yesterday's missed punches, pending approvals, device status.
 * Each person with a missed punch yesterday also gets their own reminder.
 */
export async function sendMorningSummary(today: string) {
  const p = await enabled();
  if (!p) return false;
  const rows = await prisma.attendanceDay.findMany({
    where: { date: dateOnly(today), employee: { active: true, OR: [{ deviceUserId: { not: null } }, { locationPunch: true }] } },
    include: { employee: { include: { shift: true } } },
    orderBy: { employee: { name: "asc" } },
  });
  // Nothing to report on a Sunday or holiday.
  if (rows.length === 0 || rows.every((r) => OFF.has(r.status))) return true;

  const notIn = rows.filter((r) => r.status === "ABSENT");
  const onLeave = rows.filter((r) => r.status === "LEAVE");
  const late = rows
    .map((r) => ({ r, by: minutesLate(today, r.firstIn, r.employee.shift) }))
    .filter((x) => x.by > 0);
  const prev = await lastWorkingDay(today);
  const missed = prev ? await openMissedPunches(prev, prev) : [];
  const pending =
    (await prisma.leaveRequest.count({ where: { status: "PENDING" } })) +
    (await prisma.regularisation.count({ where: { status: "PENDING" } })) +
    (await prisma.compOffClaim.count({ where: { status: "PENDING" } }));
  const devices = await prisma.device.findMany();
  const offline = devices.filter((d) => !d.lastSeenAt || Date.now() - d.lastSeenAt.getTime() > 60 * 60_000);

  const list = (title: string, items: string[]) => (items.length ? `${title} (${items.length})\n${items.map((s) => `  • ${s}`).join("\n")}\n\n` : "");
  const text =
    `Good morning. Here is ${fmtDay(today)} so far.\n\n` +
    list("Not in yet", notIn.map((r) => `${r.employee.name}${r.employee.shift.latestStart && r.employee.shift.latestStart > istTimeString(new Date()) ? ` (can start until ${r.employee.shift.latestStart})` : ""}`)) +
    list("Came late", late.map(({ r, by }) => `${r.employee.name}, in at ${istTimeString(r.firstIn!)}, ${by < 60 ? `${by} min` : fmtHours(by)} late`)) +
    list("On leave", onLeave.map((r) => r.employee.name)) +
    (prev ? list(`Missed punch on ${fmtDay(prev)}, not yet corrected`, missed.map((m) => m.employee.name)) : "") +
    (pending ? `${pending} request${pending === 1 ? "" : "s"} waiting for approval: ${portalUrl("/approvals")}\n\n` : "") +
    list("Fingerprint machine offline for over an hour", offline.map((d) => `${d.name ?? d.serial}${d.lastSeenAt ? `, last seen ${istDateString(d.lastSeenAt)} ${istTimeString(d.lastSeenAt)}` : ""}`)) +
    `${rows.filter((r) => r.firstIn).length} of ${rows.length} people have punched in.` +
    sign(p.name);

  const admins = await prisma.employee.findMany({ where: { role: "ADMIN", active: true, email: { not: null } } });
  if (admins.length > 0) await sendMail({ to: admins.map((a) => a.email!), subject: `Attendance today, ${fmtDay(today)}`, text }, p);
  if (prev) await remindMissedPunches(prev, prev);
  return true;
}

/** Missed punches still open for a whole month, for the month-end checklist. */
export async function missedPunchesInMonth(month: string) {
  const dates = monthDates(month);
  return openMissedPunches(dates[0], dates[dates.length - 1]);
}
