import Link from "next/link";
import { revalidatePath } from "next/cache";
import { notFound, redirect } from "next/navigation";
import { Prisma } from "@prisma/client";
import { requireUser } from "@/lib/server/auth";
import { prisma } from "@/lib/server/db";
import { audit } from "@/lib/server/audit";
import { announcePolicy, checklists, policyHash, readFiles } from "@/lib/server/onboarding";
import { blanksIn } from "@/lib/domain/onboarding";
import { AudienceFields, PolicyText } from "@/components/onboarding";
import { fmtDay, fmtDayYear, fmtStamp } from "@/components/format";
import { istDateString } from "@/lib/domain/time";
import { Alert, CardHead, PageHead, Person } from "@/components/ui";

export const dynamic = "force-dynamic";

const MSG: Record<string, { text: string; ok?: boolean }> = {
  saved: { text: "Saved.", ok: true },
  published: { text: "Published. Everyone it is for now has it to sign.", ok: true },
  invalid: { text: "Please give it a name, and between 0 and 365 days to sign." },
  same: { text: "There is already a policy with that name." },
  dept: { text: "Tick at least one department, or choose Everyone, before publishing." },
  empty: { text: "Write the text or attach a PDF before publishing." },
  blanks: { text: "Fill in every blank marked [[ ]] before publishing." },
  file: { text: "Only a PDF of up to 8 MB can be attached." },
  "saved-old": { text: "This version is already published, so its text can't change. Start a new version instead." },
};

export default async function PolicyAdminPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ msg?: string }> }) {
  await requireUser(["ADMIN"]);
  const id = Number((await params).id);
  const { msg } = await searchParams;
  if (!Number.isInteger(id) || id <= 0) notFound();
  const [policy, departments, lists] = await Promise.all([
    prisma.policy.findUnique({ where: { id }, include: { departments: true, versions: { orderBy: { number: "desc" }, include: { file: { select: { id: true, name: true } }, _count: { select: { signoffs: true } } } } } }),
    prisma.department.findMany({ orderBy: { name: "asc" } }),
    checklists(),
  ]);
  if (!policy) notFound();
  const here = `/admin/onboarding/policies/${id}`;
  const draft = policy.versions[0]?.publishedAt ? undefined : policy.versions[0];
  const live = policy.versions.find((v) => v.publishedAt);
  const rows = live ? lists.flatMap((c) => c.policies.filter((p) => p.versionId === live.id).map((p) => ({ c, p }))) : [];
  const blanks = draft ? blanksIn(draft.body) : [];

  // Name, audience and days. Leaves the text alone.
  async function saveAudience(form: FormData) {
    "use server";
    const u = await requireUser(["ADMIN"]);
    const dueDays = Number(form.get("dueDays"));
    const everyone = form.get("everyone") !== "no";
    const deptIds = everyone ? [] : form.getAll("departments").map(Number).filter(Boolean);
    if (!Number.isInteger(dueDays) || dueDays < 0 || dueDays > 365) redirect(`${here}?msg=invalid`);
    await prisma.policy.update({
      where: { id }, data: { dueDays, everyone, departments: { set: deptIds.map((x) => ({ id: x })) }, ...(form.has("active") ? { active: form.get("active") === "on" } : {}) },
    });
    await audit(u.id, "update", "Policy", id, { everyone, departments: deptIds, active: String(form.get("active") ?? "same") });
    revalidatePath(here);
    redirect(`${here}?msg=saved`);
  }

  async function saveDraft(form: FormData) {
    "use server";
    const u = await requireUser(["ADMIN"]);
    const versionId = Number(form.get("version"));
    const title = String(form.get("title") ?? "").trim().slice(0, 100);
    const body = String(form.get("body") ?? "").replace(/\r\n/g, "\n").trim().slice(0, 60_000);
    const changeNote = String(form.get("changeNote") ?? "").trim().slice(0, 300) || null;
    if (title.length < 2) redirect(`${here}?msg=invalid`);
    const attached = form.getAll("files").some((f) => f instanceof File && f.size > 0);
    const read = attached ? await readFiles(form) : null;
    if (read && ("problem" in read || read.files.length !== 1 || read.files[0].mime !== "application/pdf")) redirect(`${here}?msg=file`);

    let problem: string | null = null;
    try {
      problem = await prisma.$transaction(async (tx) => {
        // Only while unpublished: signed text never changes.
        const r = await tx.policyVersion.updateMany({ where: { id: versionId, policyId: id, publishedAt: null }, data: { title, body, changeNote } });
        if (r.count === 0) return "saved-old";
        await tx.policy.update({ where: { id }, data: { title } });
        if (read && "files" in read) {
          await tx.storedFile.deleteMany({ where: { policyVersionId: versionId } });
          await tx.storedFile.create({ data: { ...read.files[0], policyVersionId: versionId } });
        } else if (form.get("dropFile") === "on") await tx.storedFile.deleteMany({ where: { policyVersionId: versionId } });
        return null;
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") redirect(`${here}?msg=same`);
      throw e;
    }
    if (problem) redirect(`${here}?msg=${problem}`);
    await audit(u.id, "edit-draft", "PolicyVersion", versionId);

    if (form.get("do") === "publish") {
      const p = await prisma.policy.findUniqueOrThrow({ where: { id }, include: { departments: true } });
      const file = await prisma.storedFile.findUnique({ where: { policyVersionId: versionId }, select: { sha256: true } });
      if (!p.everyone && p.departments.length === 0) redirect(`${here}?msg=dept`);
      if (!body && !file) redirect(`${here}?msg=empty`);
      if (blanksIn(body).length > 0) redirect(`${here}?msg=blanks`);
      const done = await prisma.policyVersion.updateMany({
        // title and body again: if a colleague saved other text in between, publish nothing.
        where: { id: versionId, policyId: id, publishedAt: null, title, body },
        data: { publishedAt: new Date(), publishedById: u.id, hash: policyHash(title, body, file?.sha256 ?? null) },
      });
      if (done.count === 0) redirect(`${here}?msg=saved-old`);
      await audit(u.id, "publish", "PolicyVersion", versionId);
      void announcePolicy(versionId);
      revalidatePath(here);
      redirect(`${here}?msg=published`);
    }
    revalidatePath(here);
    redirect(`${here}?msg=saved`);
  }

  async function newVersion() {
    "use server";
    const u = await requireUser(["ADMIN"]);
    const last = await prisma.policyVersion.findFirst({ where: { policyId: id }, orderBy: { number: "desc" }, include: { file: true } });
    if (last?.publishedAt) {
      const { file } = last;
      const v = await prisma.policyVersion.create({
        data: {
          policyId: id, number: last.number + 1, title: last.title, body: last.body,
          ...(file ? { file: { create: { name: file.name, mime: file.mime, size: file.size, sha256: file.sha256, data: file.data } } } : {}),
        },
      });
      await audit(u.id, "new-version", "PolicyVersion", v.id);
    }
    revalidatePath(here);
    redirect(`${here}#text`);
  }

  return (
    <>
      <PageHead title={policy.title} sub={!policy.active ? "Withdrawn: nobody is asked to sign it." : live ? `Version ${live.number} published ${fmtDayYear(istDateString(live.publishedAt!))}` : "Draft: staff can't see it yet."}>
        <Link href="/admin/onboarding/policies" className="btn secondary">Back to policies</Link>
      </PageHead>
      {msg && MSG[msg] && <Alert kind={MSG[msg].ok ? undefined : "error"}>{MSG[msg].text}</Alert>}

      <div className="card">
        <CardHead icon="users" title="Who signs it" />
        <form action={saveAudience} className="fields">
          <AudienceFields everyone={policy.everyone} departmentIds={policy.departments.map((d) => d.id)} departments={departments} />
          <label>Days to sign<input name="dueDays" type="number" min={0} max={365} defaultValue={policy.dueDays} required /></label>
          <div className="full form-actions">
            <button type="submit" className="secondary">Save</button>
            <button type="submit" name="active" value={policy.active ? "off" : "on"} className={policy.active ? "danger" : "secondary"}>{policy.active ? "Withdraw this policy" : "Use this policy again"}</button>
          </div>
        </form>
      </div>

      {draft ? (
        <div className="card" id="text">
          <CardHead icon="pencil" title={live ? `New version ${draft.number}` : "Text"} />
          {live && <p className="sub">People keep version {live.number} until you publish this one. Then everyone signs again.</p>}
          {blanks.length > 0 && <Alert kind="warn">Still to fill in: {blanks.join("; ")}. Replace each one, with its [[ ]] marks.</Alert>}
          <form action={saveDraft} className="stack">
            <input type="hidden" name="version" value={draft.id} />
            <label>Name<input name="title" defaultValue={draft.title} required maxLength={100} /></label>
            {live && <label>What changed (shown to staff)<input name="changeNote" defaultValue={draft.changeNote ?? ""} maxLength={300} /></label>}
            <label>Text. Start a heading with ## and a bullet with -<textarea name="body" rows={22} defaultValue={draft.body} /></label>
            <label>Attach a PDF (optional){draft.file && <span>Now attached: <a href={`/api/files/${draft.file.id}`} target="_blank" rel="noreferrer">{draft.file.name}</a></span>}<input type="file" name="files" accept="application/pdf" /></label>
            {draft.file && <label className="agree"><input type="checkbox" name="dropFile" /><span>Remove the attached PDF</span></label>}
            <div className="form-actions">
              <button type="submit" name="do" value="save" className="secondary">Save draft</button>
              <Link href={`/documents/policy/${draft.id}`} className="btn secondary">See it as staff will</Link>
              <button type="submit" name="do" value="publish">Save and publish</button>
            </div>
          </form>
        </div>
      ) : live && (
        <div className="card policy-sheet" id="text">
          <CardHead icon="file" title="Text"><form action={newVersion}><button className="secondary small">Change it (new version)</button></form></CardHead>
          <PolicyText body={live.body} />
          {live.file && <p><a href={`/api/files/${live.file.id}`} target="_blank" rel="noreferrer">{live.file.name}</a></p>}
        </div>
      )}

      {live && policy.active && (
        <div className="card">
          <CardHead icon="check" title={`Version ${live.number}: ${rows.filter((r) => r.p.signedAt).length} of ${rows.length} signed`} />
          <div className="list">
            {rows.sort((a, b) => Number(!!a.p.signedAt) - Number(!!b.p.signedAt)).map(({ c, p }) => (
              <div key={c.employee.id}>
                <Person name={c.employee.name} sub={c.employee.department ?? undefined} />
                <span className="spacer" />
                {p.signedAt ? <Link href={`/documents/policy/${live.id}?emp=${c.employee.id}`} className="badge s-PRESENT">{fmtStamp(p.signedAt)}</Link> : <span className={`badge ${p.overdue ? "s-ABSENT" : "s-PENDING"}`}>Due {fmtDay(p.due)}</span>}
              </div>
            ))}
          </div>
          {rows.length === 0 && <p className="muted">Nobody is in the chosen departments.</p>}
        </div>
      )}
      {policy.versions.filter((v) => v.publishedAt && v.id !== live?.id).length > 0 && (
        <details className="howto"><summary>Older versions</summary>
          <ul className="plain-list" style={{ marginTop: 8 }}>{policy.versions.filter((v) => v.publishedAt && v.id !== live?.id).map((v) => <li key={v.id}><Link href={`/documents/policy/${v.id}`}>Version {v.number}</Link>, published {fmtDayYear(istDateString(v.publishedAt!))}, {v._count.signoffs} signed</li>)}</ul>
        </details>
      )}
    </>
  );
}
