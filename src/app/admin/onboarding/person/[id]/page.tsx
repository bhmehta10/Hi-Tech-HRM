import Link from "next/link";
import { revalidatePath } from "next/cache";
import { notFound, redirect } from "next/navigation";
import { requireUser } from "@/lib/server/auth";
import { prisma } from "@/lib/server/db";
import { audit } from "@/lib/server/audit";
import { checklistOf, decideUpload, saveUpload, type Entry } from "@/lib/server/onboarding";
import { isOpen } from "@/lib/domain/onboarding";
import { Files, Progress, StateBadge, UPLOAD_PROBLEM } from "@/components/onboarding";
import { UploadForm } from "@/components/UploadForm";
import { fmtDay, fmtDayYear, fmtStamp } from "@/components/format";
import { Alert, CardHead, Empty, PageHead } from "@/components/ui";

export const dynamic = "force-dynamic";

const OK: Record<string, string> = {
  uploaded: "Saved.", approved: "Marked as checked.", rejected: "Sent back. The person sees your note.", ticked: "Ticked.",
  waived: "Marked as not needed.", cleared: "Cleared. Any files for it were deleted.", shown: "Saved.",
};
const BAD: Record<string, string> = {
  ...UPLOAD_PROBLEM, note: "Please write a short reason, so the person knows what to do.",
  moved: "A newer copy came in, or someone already answered. Please look at it again.",
};

export default async function PersonOnboardingPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ msg?: string }> }) {
  await requireUser(["ADMIN"]);
  const id = Number((await params).id);
  const { msg } = await searchParams;
  if (!Number.isInteger(id) || id <= 0) notFound();
  const emp = await prisma.employee.findUnique({ where: { id }, select: { name: true, code: true, active: true, noChecklist: true } });
  if (!emp) notFound();
  const list = await checklistOf(id);
  const here = `/admin/onboarding/person/${id}`;

  async function upload(form: FormData) {
    "use server";
    const u = await requireUser(["ADMIN"]);
    const problem = await saveUpload(u.id, true, id, Number(form.get("itemId")), form);
    revalidatePath(here);
    redirect(`${here}?msg=${problem ?? "uploaded"}`);
  }

  async function decide(form: FormData) {
    "use server";
    const u = await requireUser(["ADMIN"]);
    const approve = form.get("do") === "approve";
    const note = String(form.get("note") ?? "").trim().slice(0, 300);
    if (!approve && !note) redirect(`${here}?msg=note`);
    // Only answers that belong to this person's page.
    const row = await prisma.employeeItem.findFirst({ where: { id: Number(form.get("answer")), employeeId: id } });
    const ok = row && (await decideUpload(u.id, row.id, String(form.get("seen")), approve, note));
    revalidatePath(here);
    redirect(`${here}?msg=${!ok ? "moved" : approve ? "approved" : "rejected"}`);
  }

  // Tick a step, or say a line isn't needed for this person.
  async function mark(form: FormData) {
    "use server";
    const u = await requireUser(["ADMIN"]);
    const itemId = Number(form.get("itemId"));
    const waive = form.get("do") === "waive";
    const note = String(form.get("note") ?? "").trim().slice(0, 300);
    if (waive && !note) redirect(`${here}?msg=note`);
    const entry = (await checklistOf(id))?.entries.find((x) => x.itemId === itemId);
    if (!entry || (!waive && entry.kind !== "TASK")) redirect(here);
    const data = { status: waive ? ("WAIVED" as const) : ("APPROVED" as const), note: note || null, decidedById: u.id, decidedAt: new Date() };
    // Never over an upload that is waiting or checked.
    if (entry.state === "checking" || entry.state === "done" || entry.state === "expiring") redirect(`${here}?msg=moved`);
    await prisma.employeeItem.upsert({ where: { employeeId_itemId: { employeeId: id, itemId } }, create: { employeeId: id, itemId, ...data }, update: data });
    await audit(u.id, waive ? "waive" : "tick", "EmployeeItem", undefined, { employeeId: id, item: entry.title });
    revalidatePath(here);
    redirect(`${here}?msg=${waive ? "waived" : "ticked"}`);
  }

  // Back to "to do": undoes a tick, or deletes a document that should not be kept.
  async function clear(form: FormData) {
    "use server";
    const u = await requireUser(["ADMIN"]);
    const row = await prisma.employeeItem.findFirst({ where: { id: Number(form.get("answer")), employeeId: id }, include: { item: true, _count: { select: { files: true } } } });
    if (!row) redirect(here);
    await prisma.employeeItem.delete({ where: { id: row.id } });
    await audit(u.id, "clear", "EmployeeItem", row.id, { employeeId: id, item: row.item.title, filesDeleted: row._count.files });
    revalidatePath(here);
    redirect(`${here}?msg=cleared`);
  }

  async function setShown(form: FormData) {
    "use server";
    const u = await requireUser(["ADMIN"]);
    const noChecklist = form.get("do") === "hide";
    await prisma.employee.update({ where: { id }, data: { noChecklist } });
    await audit(u.id, noChecklist ? "no-checklist" : "checklist", "Employee", id);
    revalidatePath(here);
    redirect(`${here}?msg=shown`);
  }

  const card = (x: Entry) => (
    <div key={x.itemId} id={`item-${x.itemId}`} className="onb-row">
      <div className="grow">
        <b>{x.title}</b>{!x.required && <span className="muted"> (optional)</span>}
        {isOpen(x.state) && <div className="muted">{x.help}</div>}
        {isOpen(x.state) && x.required && <div className="muted">{x.state === "expired" ? "Ran out on" : "Due"} {fmtDay(x.due)}</div>}
        {x.answer?.note && <div className="muted">{x.state === "again" ? "Sent back: " : "Note: "}{x.answer.note}</div>}
        {x.answer?.expiresOn && <div className="muted">Valid until {fmtDayYear(x.answer.expiresOn)}</div>}
        {x.answer?.decidedAt && x.state !== "again" && <div className="muted">{x.kind === "TASK" ? "Done" : "Checked"} {fmtStamp(x.answer.decidedAt)}</div>}
        {x.answer && <Files files={x.answer.files} />}
      </div>
      {(x.required || x.answer) && <StateBadge state={x.state} overdue={x.overdue} forHr />}
      {x.state === "checking" && (
        <form action={decide} className="full-row decide">
          <input type="hidden" name="answer" value={x.answer!.id} /><input type="hidden" name="seen" value={x.answer!.uploadedAt.getTime()} />
          <button className="good small" name="do" value="approve">Correct</button>
          <input name="note" placeholder="Reason, if sending back" maxLength={300} aria-label={`Reason for sending back ${x.title}`} />
          <button className="danger small" name="do" value="reject">Send back</button>
        </form>
      )}
      {isOpen(x.state) && x.kind === "TASK" && <form action={mark} className="full-row"><input type="hidden" name="itemId" value={x.itemId} /><button className="small" name="do" value="tick">Mark done</button></form>}
      {isOpen(x.state) && x.kind === "ISSUE" && <div className="full-row"><UploadForm action={upload} itemId={x.itemId} title={x.title} hasExpiry={x.hasExpiry} /></div>}
      <details className="full-row more-actions">
        <summary className="muted">More</summary>
        <div className="stack-sm">
          {x.kind !== "TASK" && !(isOpen(x.state) && x.kind === "ISSUE") && <UploadForm key={x.answer?.uploadedAt.getTime() ?? 0} action={upload} itemId={x.itemId} title={x.title} hasExpiry={x.hasExpiry} label={x.answer?.files.length ? "Replace with this" : "Upload for them"} />}
          {isOpen(x.state) && (
            <form action={mark} className="decide"><input type="hidden" name="itemId" value={x.itemId} /><input name="note" placeholder="Why it isn't needed" maxLength={300} aria-label={`Why ${x.title} isn't needed`} /><button className="secondary small" name="do" value="waive">Not needed</button></form>
          )}
          {x.answer && <form action={clear}><input type="hidden" name="answer" value={x.answer.id} /><button className="danger small">{x.answer.files.length ? "Delete the file and ask again" : "Undo"}</button></form>}
        </div>
      </details>
    </div>
  );

  const group = (kind: Entry["kind"], icon: string, title: string, sub: string) => {
    const rows = list!.entries.filter((x) => x.kind === kind);
    return rows.length > 0 && (
      <div className="card"><CardHead icon={icon} title={title} /><p className="sub">{sub}</p><div className="list">{rows.map(card)}</div></div>
    );
  };

  return (
    <>
      <PageHead title={emp.name} sub={list ? `${emp.code}, ${list.employee.department ?? "no department"}, joined ${fmtDayYear(list.employee.joinDate)}${list.employee.isNew ? " (new joiner)" : ""}` : emp.code}>
        <Link href="/admin/onboarding" className="btn secondary">Back to people</Link>
      </PageHead>
      {msg && OK[msg] && <Alert>{OK[msg]}</Alert>}
      {msg && BAD[msg] && <Alert kind="error">{BAD[msg]}</Alert>}

      {!list ? (
        <div className="card">
          <Empty icon="file">{emp.active ? "This login has no checklist, because it is not a person (for example a shared HR login)." : "This person has left, so there is no open checklist."}</Empty>
          {emp.active && <form action={setShown} style={{ textAlign: "center" }}><button className="secondary" name="do" value="show">Give them a checklist</button></form>}
        </div>
      ) : (
        <>
          <div className="card">
            <CardHead icon="check" title={`${list.done} of ${list.total} finished`}>{list.overdue > 0 && <span className="badge s-ABSENT">{list.overdue} late</span>}</CardHead>
            <Progress done={list.done} total={list.total} />
          </div>
          {group("ISSUE", "briefcase", "Letters from the company", "HR uploads these. The employee can open them on their own page.")}
          {group("TASK", "check", "Steps for HR", "Tick each one when it is really done. The date is saved.")}
          {group("UPLOAD", "upload", "Papers from the employee", "Open the file, compare it with the person's details, then press Correct.")}
          <div className="card">
            <CardHead icon="shield" title="Policies" />
            {list.policies.length === 0 ? <p className="muted">No published policy applies to this person yet.</p> : (
              <div className="list">
                {list.policies.map((p) => (
                  <div key={p.versionId} className="onb-row">
                    <div className="grow"><b>{p.title}</b><div className="muted">{p.signedAt ? `Signed ${fmtStamp(p.signedAt)}` : `Due ${fmtDay(p.due)}`}, version {p.number}</div></div>
                    <StateBadge state={p.signedAt ? "done" : "todo"} overdue={p.overdue} />
                    {p.signedAt && <Link href={`/documents/policy/${p.versionId}?emp=${id}`} className="btn small secondary">Signed copy</Link>}
                  </div>
                ))}
              </div>
            )}
          </div>
          <form action={setShown}><button className="ghost small" name="do" value="hide">This login is not a person: remove its checklist</button></form>
        </>
      )}
    </>
  );
}
