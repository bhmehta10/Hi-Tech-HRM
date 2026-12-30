// Reads and changes the onboarding checklist, uploaded documents and policy sign-offs.
import { createHash } from "node:crypto";
import type { ChecklistKind, Prisma } from "@prisma/client";
import { prisma } from "./db";
import { companyProfile } from "./company";
import { audit } from "./audit";
import { enabled, sign } from "./notify";
import { portalUrl, sendMail } from "./mail";
import {
  appliesTo, canUpload, dueDate, isNewJoiner, isOpen, itemState, MAX_FILES, MAX_TOTAL, sniffFile,
  type Dates, type EntryState,
} from "../domain/onboarding";
import { DEFAULT_ITEMS, DEFAULT_POLICIES, DEPT_MATCH, type DeptKey } from "../domain/onboarding-defaults";
import { addDays, istDateString, todayIst, weekday } from "../domain/time";
import { fmtDate, fmtDay } from "../../components/format";

export interface FileInfo { id: number; name: string; mime: string; size: number }
export interface Entry {
  itemId: number; kind: ChecklistKind; title: string; help: string; required: boolean; hasExpiry: boolean;
  state: EntryState; due: string; overdue: boolean;
  answer: { id: number; note: string | null; expiresOn: string | null; uploadedAt: Date; decidedAt: Date | null; files: FileInfo[] } | null;
}
export interface PolicyEntry {
  policyId: number; versionId: number; number: number; title: string; changeNote: string | null;
  signedAt: Date | null; due: string; overdue: boolean;
}
export interface Checklist {
  employee: { id: number; name: string; code: string; email: string | null; department: string | null; joinDate: string; isNew: boolean };
  entries: Entry[]; policies: PolicyEntry[];
  /** Required lines and policies: finished and total */
  done: number; total: number;
  /** What the employee must do now, what HR must do (issue, tick), and what HR must check */
  mine: number; hr: number; toCheck: number; overdue: number;
}

const FILE_INFO = { select: { id: true, name: true, mime: true, size: true }, orderBy: { id: "asc" } } satisfies Prisma.EmployeeItem$filesArgs;

export async function onboardingDates(): Promise<Dates> {
  const p = await companyProfile();
  const d = (x: Date | null) => (x ? fmtDate(x) : null);
  return { openOn: d(p.onboardingOpenOn), newFrom: d(p.onboardingNewFrom), existingDue: d(p.onboardingExistingDue) };
}

/** Opened, and the opening day has come: staff see their checklist. */
export const isOpenToStaff = (d: Dates, today = todayIst()) => d.openOn !== null && d.openOn <= today;

/** Newest published version of each active policy. */
async function livePolicies() {
  const rows = await prisma.policy.findMany({
    where: { active: true },
    include: { departments: { select: { id: true } }, versions: { where: { publishedAt: { not: null } }, orderBy: { number: "desc" }, take: 1, select: { id: true, number: true, title: true, changeNote: true, publishedAt: true } } },
    orderBy: [{ sort: "asc" }, { id: "asc" }],
  });
  return rows.filter((p) => p.versions.length > 0).map((p) => ({ policy: p, version: p.versions[0] }));
}

/** The checklist of each person, worked out from the current rules, so a move to another department shows at once. */
export async function checklists(where: Prisma.EmployeeWhereInput = {}, today = todayIst()): Promise<Checklist[]> {
  const [dates, items, live, employees] = await Promise.all([
    onboardingDates(),
    prisma.checklistItem.findMany({ where: { active: true }, include: { departments: { select: { id: true } } }, orderBy: [{ sort: "asc" }, { id: "asc" }] }),
    livePolicies(),
    prisma.employee.findMany({
      where: { active: true, noChecklist: false, ...where },
      select: {
        id: true, name: true, code: true, email: true, joinDate: true, departmentId: true, department: { select: { name: true } },
        checklist: { include: { files: FILE_INFO } }, policySignoffs: { select: { versionId: true, signedAt: true } },
      },
      orderBy: { name: "asc" },
    }),
  ]);

  return employees.map((e) => {
    const person = { departmentId: e.departmentId, joinDate: fmtDate(e.joinDate) };
    const answers = new Map(e.checklist.map((a) => [a.itemId, a]));
    const signed = new Map(e.policySignoffs.map((s) => [s.versionId, s.signedAt]));

    const entries: Entry[] = items
      .filter((i) => appliesTo({ everyone: i.everyone, departmentIds: i.departments.map((x) => x.id), newOnly: i.newOnly }, person, dates))
      .map((i) => {
        const a = answers.get(i.id) ?? null;
        const expiresOn = a?.expiresOn ? fmtDate(a.expiresOn) : null;
        const state = itemState(a ? { status: a.status, expiresOn } : null, today);
        const due = state === "expired" ? expiresOn! : dueDate(i.dueDays, istDateString(i.createdAt), person, dates);
        return {
          itemId: i.id, kind: i.kind, title: i.title, help: i.help, required: i.required, hasExpiry: i.hasExpiry, state, due,
          overdue: i.required && isOpen(state) && due < today,
          answer: a && { id: a.id, note: a.note, expiresOn, uploadedAt: a.uploadedAt, decidedAt: a.decidedAt, files: a.files },
        };
      });
    const policies: PolicyEntry[] = live
      .filter(({ policy }) => appliesTo({ everyone: policy.everyone, departmentIds: policy.departments.map((x) => x.id) }, person, dates))
      .map(({ policy, version }) => {
        const signedAt = signed.get(version.id) ?? null;
        const due = dueDate(policy.dueDays, istDateString(version.publishedAt!), person, dates);
        return { policyId: policy.id, versionId: version.id, number: version.number, title: version.title, changeNote: version.changeNote, signedAt, due, overdue: !signedAt && due < today };
      });

    const required = entries.filter((x) => x.required);
    const finished = (s: EntryState) => s === "done" || s === "waived" || s === "expiring";
    const open = required.filter((x) => isOpen(x.state));
    const unsigned = policies.filter((p) => !p.signedAt);
    return {
      employee: { id: e.id, name: e.name, code: e.code, email: e.email, department: e.department?.name ?? null, joinDate: person.joinDate, isNew: isNewJoiner(person, dates) },
      entries, policies,
      done: required.filter((x) => finished(x.state)).length + policies.length - unsigned.length,
      total: required.length + policies.length,
      mine: open.filter((x) => x.kind === "UPLOAD").length + unsigned.length,
      hr: open.filter((x) => x.kind !== "UPLOAD").length,
      toCheck: entries.filter((x) => x.state === "checking").length,
      overdue: open.filter((x) => x.overdue).length + unsigned.filter((p) => p.overdue).length,
    };
  });
}

export const checklistOf = async (employeeId: number) => (await checklists({ id: employeeId }))[0] ?? null;

// ---------- uploads ----------

export type UploadProblem = "no-file" | "too-many" | "too-big" | "bad-type" | "expiry" | "not-allowed";

/** Reads and checks the files of a form. */
export async function readFiles(form: FormData): Promise<{ problem: UploadProblem } | { files: { name: string; mime: string; size: number; sha256: string; data: Uint8Array<ArrayBuffer> }[] }> {
  const given = form.getAll("files").filter((f): f is File => f instanceof File && f.size > 0);
  if (given.length === 0) return { problem: "no-file" };
  if (given.length > MAX_FILES) return { problem: "too-many" };
  if (given.reduce((n, f) => n + f.size, 0) > MAX_TOTAL) return { problem: "too-big" };
  const files = [];
  for (const f of given) {
    const data = new Uint8Array(await f.arrayBuffer());
    const mime = sniffFile(data);
    if (!mime) return { problem: "bad-type" };
    const ext = mime === "application/pdf" ? "pdf" : mime === "image/png" ? "png" : "jpg";
    const base = f.name.replace(/\.[^.]*$/, "").replace(/[^\p{L}\p{N} _().-]/gu, "").trim().slice(0, 60) || "document";
    files.push({ name: `${base}.${ext}`, mime, size: data.length, sha256: createHash("sha256").update(data).digest("hex"), data });
  }
  return { files };
}

/** Saves an upload. The employee's own waits for HR to check; what HR uploads is already checked. */
export async function saveUpload(actorId: number, byHr: boolean, employeeId: number, itemId: number, form: FormData): Promise<UploadProblem | null> {
  const list = await checklistOf(employeeId);
  const entry = list?.entries.find((x) => x.itemId === itemId);
  if (!entry || entry.kind === "TASK") return "not-allowed";
  if (!byHr && (entry.kind !== "UPLOAD" || !canUpload(entry.state))) return "not-allowed";
  const read = await readFiles(form);
  if ("problem" in read) return read.problem;
  const expiry = String(form.get("expiresOn") ?? "");
  if (entry.hasExpiry && !(/^\d{4}-\d{2}-\d{2}$/.test(expiry) && !Number.isNaN(Date.parse(expiry)) && expiry >= todayIst())) return "expiry";

  const data = {
    status: byHr ? ("APPROVED" as const) : ("PENDING" as const), note: null, uploadedById: actorId, uploadedAt: new Date(),
    expiresOn: entry.hasExpiry ? new Date(`${expiry}T00:00:00Z`) : null,
    decidedById: byHr ? actorId : null, decidedAt: byHr ? new Date() : null,
  };
  const id = await prisma.$transaction(async (tx) => {
    const row = await tx.employeeItem.upsert({ where: { employeeId_itemId: { employeeId, itemId } }, create: { employeeId, itemId, ...data }, update: data });
    // Only the latest copy is kept: old copies of identity papers are a risk, not a record.
    await tx.storedFile.deleteMany({ where: { employeeItemId: row.id } });
    for (const f of read.files) await tx.storedFile.create({ data: { ...f, employeeItemId: row.id } });
    return row.id;
  });
  await audit(actorId, "upload", "EmployeeItem", id, { employeeId, item: entry.title, files: read.files.length });
  return null;
}

/** HR's answer to an upload. False when the person has sent another copy since HR opened the page. */
export async function decideUpload(actorId: number, id: number, seenUpload: string, approve: boolean, note: string) {
  const r = await prisma.employeeItem.updateMany({
    where: { id, status: "PENDING", uploadedAt: new Date(Number(seenUpload)) },
    data: { status: approve ? "APPROVED" : "REJECTED", note: approve ? null : note, decidedById: actorId, decidedAt: new Date() },
  });
  if (r.count === 0) return false;
  await audit(actorId, approve ? "approve" : "reject", "EmployeeItem", id);
  if (!approve) {
    const p = await enabled();
    const a = await prisma.employeeItem.findUnique({ where: { id }, include: { employee: true, item: true } });
    if (p && a?.employee.email) {
      await sendMail({
        to: a.employee.email, subject: `Please send your ${a.item.title} again`,
        text: `Hello ${a.employee.name.split(" ")[0]},\n\nHR could not accept your ${a.item.title}:\n${note}\n\nUpload it again here: ${portalUrl("/documents")}${sign(p.name)}`,
      }, p);
    }
  }
  return true;
}

// ---------- policies ----------

export function policyHash(title: string, body: string, fileSha: string | null) {
  return createHash("sha256").update(JSON.stringify([title, body, fileSha])).digest("hex");
}

/** A published version the person may read: one on their list now, or one they signed before. */
export async function readableVersion(versionId: number, user: { id: number; role: string }) {
  const v = await prisma.policyVersion.findUnique({
    where: { id: versionId },
    include: { policy: true, file: { select: { id: true, name: true, size: true } }, signoffs: { where: { employeeId: user.id } } },
  });
  if (!v) return null;
  if (user.role === "ADMIN") return v;
  if (!v.publishedAt) return null;
  if (v.signoffs.length > 0) return v;
  if (!isOpenToStaff(await onboardingDates())) return null;
  return (await checklistOf(user.id))?.policies.some((p) => p.versionId === versionId) ? v : null;
}

/** Tells everyone who has to sign a newly published policy. */
export async function announcePolicy(versionId: number) {
  try {
    const p = await enabled();
    if (!p || !isOpenToStaff(await onboardingDates())) return;
    for (const c of await checklists()) {
      const mine = c.policies.find((x) => x.versionId === versionId && !x.signedAt);
      if (!mine || !c.employee.email) continue;
      await sendMail({
        to: c.employee.email, subject: `Please read and sign: ${mine.title}`,
        text: `Hello ${c.employee.name.split(" ")[0]},\n\n${mine.number > 1 ? "This policy has changed" : "There is a new policy for you"}: ${mine.title}.${mine.changeNote ? `\nWhat changed: ${mine.changeNote}` : ""}\n\nPlease read and sign it by ${fmtDay(mine.due)}: ${portalUrl(`/documents/policy/${versionId}`)}${sign(p.name)}`,
      }, p);
    }
  } catch (e) {
    console.error("[onboarding]", e);
  }
}

// ---------- recommended set ----------

/** Adds the recommended lines and policy drafts that aren't there yet. Nothing existing is changed. */
export async function loadDefaults(actorId: number) {
  const departments = await prisma.department.findMany();
  const link = (k?: DeptKey) => (k ? { connect: departments.filter((d) => DEPT_MATCH[k].test.test(d.name)).map((d) => ({ id: d.id })) } : undefined);
  const haveItems = new Set((await prisma.checklistItem.findMany({ select: { title: true } })).map((x) => x.title));
  const havePolicies = new Set((await prisma.policy.findMany({ select: { title: true } })).map((x) => x.title));
  let added = 0;
  for (const [i, d] of DEFAULT_ITEMS.entries()) {
    if (haveItems.has(d.title)) continue;
    await prisma.checklistItem.create({
      data: { kind: d.kind, title: d.title, help: d.help, everyone: !d.dept, departments: link(d.dept), newOnly: !!d.newOnly, required: !d.optional, dueDays: d.dueDays, hasExpiry: !!d.hasExpiry, sort: (i + 1) * 10 },
    });
    added++;
  }
  for (const [i, d] of DEFAULT_POLICIES.entries()) {
    if (havePolicies.has(d.title)) continue;
    await prisma.policy.create({
      data: { title: d.title, everyone: !d.dept, departments: link(d.dept), dueDays: d.dueDays, sort: (i + 1) * 10, versions: { create: { number: 1, title: d.title, body: d.body } } },
    });
    added++;
  }
  await audit(actorId, "load-defaults", "Onboarding", undefined, { added });
  return added;
}

// ---------- weekly reminder ----------

/** Mondays: each person gets their own open lines (due within a week or late), HR gets one summary. */
export async function runOnboardingReminders(today: string) {
  if (weekday(today) !== 1) return;
  const company = await companyProfile();
  if (company.lastOnboardingOn === today) return;
  const p = await enabled();
  if (!p || !isOpenToStaff(await onboardingDates(), today)) return;
  await prisma.companyProfile.update({ where: { id: 1 }, data: { lastOnboardingOn: today } });

  const lists = await checklists({}, today);
  const soon = addDays(today, 7);
  for (const c of lists) {
    if (!c.employee.email) continue;
    const lines = [
      ...c.entries.filter((x) => x.kind === "UPLOAD" && ((x.required && isOpen(x.state) && x.due <= soon) || x.state === "expiring"))
        .map((x) => `  • ${x.title}${x.state === "expiring" ? `, runs out on ${fmtDay(x.answer!.expiresOn!)}` : `, ${x.overdue ? "was due" : "due"} ${fmtDay(x.due)}`}`),
      ...c.policies.filter((x) => !x.signedAt && x.due <= soon).map((x) => `  • Read and sign: ${x.title}, ${x.overdue ? "was due" : "due"} ${fmtDay(x.due)}`),
    ];
    if (lines.length === 0) continue;
    await sendMail({
      to: c.employee.email, subject: `${lines.length} thing${lines.length === 1 ? "" : "s"} to finish in the HRM`,
      text: `Hello ${c.employee.name.split(" ")[0]},\n\nPlease finish these:\n\n${lines.join("\n")}\n\nOpen your list: ${portalUrl("/documents")}${sign(p.name)}`,
    }, p);
  }
  const rows = lists.filter((c) => c.overdue || c.toCheck || c.hr);
  const admins = await prisma.employee.findMany({ where: { role: "ADMIN", active: true, email: { not: null } } });
  if (rows.length === 0 || admins.length === 0) return;
  await sendMail({
    to: admins.map((a) => a.email!), subject: "Onboarding: what is still open",
    text: `${rows.map((c) => `  • ${c.employee.name}: ${[c.toCheck && `${c.toCheck} to check`, c.hr && `${c.hr} for HR to do`, c.overdue && `${c.overdue} late`].filter(Boolean).join(", ")}`).join("\n")}\n\nOpen: ${portalUrl("/admin/onboarding")}${sign(p.name)}`,
  }, p);
}
