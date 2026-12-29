// The monthly attendance report: loads it, emails it on the 1st, reminds on the 3rd, and tracks who answered.
import { prisma } from "./db";
import { companyProfile } from "./company";
import { mailConfigured, portalUrl, sendMail } from "./mail";
import { enabled, sign } from "./notify";
import { isMonthLocked, processMonth } from "./attendance-service";
import { addMonthKey } from "../domain/leave-policy";
import { correctionDeadline, dayIssue, monthBeingChecked } from "../domain/attendance-report";
import { summariseMonth } from "../domain/payroll-export";
import { addDays, dateOnly, istDateTime, monthDates } from "../domain/time";
import { fmtDate, fmtDay, fmtMonth, fmtTime } from "../../components/format";
import { statusLabel } from "../../components/StatusBadge";

const inMonth = (month: string) => {
  const d = monthDates(month);
  return { gte: dateOnly(d[0]), lte: dateOnly(d[d.length - 1]) };
};

/** Active staff who punch, and had joined by the end of the month. People who never punch, such as the Director, are left out. */
const reportStaff = (month: string) =>
  prisma.employee.findMany({
    where: { active: true, joinDate: { lte: inMonth(month).lte }, OR: [{ deviceUserId: { not: null } }, { locationPunch: true }] },
    orderBy: { name: "asc" },
  });

/** One person's month: every day, what to look at, and any request already sent for that day. */
export async function monthlyReport(employeeId: number, month: string) {
  const range = inMonth(month);
  const own = { employeeId, status: "PENDING" as const };
  const [days, unpaid, regs, visits, leaves] = await Promise.all([
    prisma.attendanceDay.findMany({ where: { employeeId, date: range }, orderBy: { date: "asc" } }),
    prisma.leaveType.findMany({ where: { paid: false } }),
    prisma.regularisation.findMany({ where: { ...own, date: range } }),
    prisma.customerVisit.findMany({ where: { ...own, date: range } }),
    prisma.leaveRequest.findMany({ where: { ...own, fromDate: { lte: range.lte }, toDate: { gte: range.gte } } }),
  ]);
  const waiting = new Set([...regs, ...visits].map((r) => fmtDate(r.date)));
  for (const l of leaves) for (let d = fmtDate(l.fromDate); d <= fmtDate(l.toDate); d = addDays(d, 1)) waiting.add(d);
  const rows = days.map((d) => ({ ...d, day: fmtDate(d.date), issue: dayIssue(d), waiting: waiting.has(fmtDate(d.date)) }));
  return { rows, issues: rows.filter((r) => r.issue), summary: summariseMonth(days, new Set(unpaid.map((l) => l.code))) };
}

/** Who has answered: confirmed the month, or sent a correction, visit or leave for it since it ended. */
async function answersFor(month: string) {
  const range = inMonth(month);
  const since = { status: { not: "CANCELLED" as const }, createdAt: { gte: istDateTime(`${addMonthKey(month, 1)}-01`, "00:00") } };
  const [reports, regs, visits, leaves] = await Promise.all([
    prisma.attendanceReport.findMany({ where: { month } }),
    prisma.regularisation.findMany({ where: { ...since, date: range }, select: { employeeId: true } }),
    // A visit HR enters is not the person's own answer.
    prisma.customerVisit.findMany({ where: { ...since, date: range, enteredById: null }, select: { employeeId: true } }),
    prisma.leaveRequest.findMany({ where: { ...since, fromDate: { lte: range.lte }, toDate: { gte: range.gte } }, select: { employeeId: true } }),
  ]);
  const byEmp = new Map(reports.map((r) => [r.employeeId, r]));
  const corrected = new Set([...regs, ...visits, ...leaves].map((r) => r.employeeId));
  const answer = (id: number) => (byEmp.get(id)?.confirmedAt ? "confirmed" : corrected.has(id) ? "correction" : "none") as "confirmed" | "correction" | "none";
  return { reports: byEmp, answer };
}

/** The Home page note while last month is open and this person has not answered yet. */
export async function reportBanner(employeeId: number, today: string) {
  const month = monthBeingChecked(today);
  if (!month || (await isMonthLocked(month))) return null;
  if (!(await reportStaff(month)).some((e) => e.id === employeeId)) return null;
  if ((await answersFor(month)).answer(employeeId) !== "none") return null;
  const { issues } = await monthlyReport(employeeId, month);
  return { month, deadline: correctionDeadline(month), open: issues.filter((i) => !i.waiting).length };
}

/** This person's answer for one month, and whether they can still give one. */
export async function myAnswer(employeeId: number, month: string, today: string) {
  const { answer } = await answersFor(month);
  return { answer: answer(employeeId), canAnswer: monthBeingChecked(today) === month && !(await isMonthLocked(month)) };
}

export async function confirmReport(employeeId: number, month: string, today: string) {
  if (!(await myAnswer(employeeId, month, today)).canAnswer) return false;
  const confirmedAt = new Date();
  await prisma.attendanceReport.upsert({
    where: { employeeId_month: { employeeId, month } }, create: { employeeId, month, confirmedAt }, update: { confirmedAt },
  });
  return true;
}

/** For HR: everyone's answer for a month. Null for months from before the report existed, or not over yet. */
export async function reportAnswers(month: string, today: string) {
  if (month >= today.slice(0, 7)) return null;
  const { reports, answer } = await answersFor(month);
  if (monthBeingChecked(today) !== month && reports.size === 0) return null;
  const p = await companyProfile();
  const people = await Promise.all((await reportStaff(month)).map(async (e) => ({
    id: e.id, name: e.name, hasEmail: !!e.email, answer: answer(e.id), reminded: !!reports.get(e.id)?.remindedAt,
    open: (await monthlyReport(e.id, month)).issues.filter((i) => !i.waiting).length,
  })));
  return { deadline: correctionDeadline(month), emailOn: mailConfigured(p) && p.alertsOn, people };
}

type Report = Awaited<ReturnType<typeof monthlyReport>>;

function reportText(name: string, month: string, r: Report, company: string) {
  const deadline = fmtDay(correctionDeadline(month));
  const s = r.summary;
  const line = (d: Report["rows"][number]) => `  ${fmtDay(d.day)}: ${statusLabel(d.status)}${d.leaveCode ? ` (${d.leaveCode})` : ""}${d.firstIn ? `, in ${fmtTime(d.firstIn)}, out ${fmtTime(d.lastOut)}` : ""}`;
  return (
    `Hello ${name.split(" ")[0]},\n\nHere is your attendance for ${fmtMonth(month)}.\n\n` +
    (r.issues.length
      ? `Please look at (${r.issues.length})\n${r.issues.map((d) => `  • ${fmtDay(d.day)}: ${d.issue}${d.firstIn ? ` (in ${fmtTime(d.firstIn)}, out ${fmtTime(d.lastOut)})` : ""}${d.waiting ? " - your request is waiting for approval" : ""}`).join("\n")}\n\n`
      : "No missed punches, late marks, half days or absences.\n\n") +
    `Open your report to say it is right or send a correction, by ${deadline}:\n${portalUrl(`/attendance/report?month=${month}`)}\n\n` +
    `Summary\n  Present ${s.present}, half days ${s.halfDays}, leave ${s.paidLeave + s.unpaidLeave}, absent ${s.absent}, missed punch ${s.missedPunch}, late ${s.lateCount}\n  Paid days so far: ${s.paidDays} of ${monthDates(month).length}\n\n` +
    `Day by day\n${r.rows.map(line).join("\n")}` +
    sign(company)
  );
}

/**
 * Called by the scheduler every 15 minutes; does something only from the 1st to the 3rd. Each email is
 * marked as it goes, so a restart sends nothing twice, a failed one is tried again, and if email is
 * switched on during the 2nd or 3rd the reports still go out.
 */
export async function runMonthlyReports(today: string) {
  const month = monthBeingChecked(today);
  if (!month || (await isMonthLocked(month))) return;
  if ((await companyProfile()).lastReportMonth !== month) {
    // Count late-arriving punches and holidays before anyone reads the report.
    await processMonth(month);
    await prisma.companyProfile.update({ where: { id: 1 }, data: { lastReportMonth: month } });
  }
  const p = await enabled();
  if (!p) return;
  const { reports, answer } = await answersFor(month);
  const lastDay = today === correctionDeadline(month);
  const startOfToday = istDateTime(today, "00:00");
  for (const e of await reportStaff(month)) {
    const sent = reports.get(e.id);
    const remind = !!sent?.emailedAt;
    if (!e.email || (remind && (!lastDay || sent.remindedAt || sent.emailedAt! >= startOfToday || answer(e.id) !== "none"))) continue;
    const r = await monthlyReport(e.id, month);
    // Nothing recorded at all (added after the month ended): an empty report would only confuse.
    if (r.rows.length === 0) continue;
    const mail = await sendMail({
      to: e.email,
      subject: remind ? `Reminder: check your ${fmtMonth(month)} attendance today` : `Your attendance for ${fmtMonth(month)}`,
      text: reportText(e.name, month, r, p.name),
    }, p);
    if (!mail.ok) continue;
    const mark = remind ? { remindedAt: new Date() } : { emailedAt: new Date() };
    await prisma.attendanceReport.upsert({ where: { employeeId_month: { employeeId: e.id, month } }, create: { employeeId: e.id, month, ...mark }, update: mark });
  }
}
