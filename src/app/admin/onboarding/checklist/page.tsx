import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { Prisma, type ChecklistKind } from "@prisma/client";
import { requireUser } from "@/lib/server/auth";
import { prisma } from "@/lib/server/db";
import { audit } from "@/lib/server/audit";
import { AudienceFields, audienceLabel, OnboardingTabs } from "@/components/onboarding";
import { Alert, CardHead, PageHead } from "@/components/ui";

export const dynamic = "force-dynamic";

const KIND: Record<ChecklistKind, { label: string; sub: string; icon: string }> = {
  UPLOAD: { label: "Papers from the employee", sub: "The employee uploads these and HR checks them.", icon: "upload" },
  ISSUE: { label: "Letters from the company", sub: "HR uploads these and the employee can open them.", icon: "briefcase" },
  TASK: { label: "Steps for HR", sub: "HR ticks these off.", icon: "check" },
};

const Line = z.object({
  kind: z.enum(["UPLOAD", "ISSUE", "TASK"]),
  title: z.string().trim().min(2).max(100),
  help: z.string().trim().max(500),
  dueDays: z.coerce.number().int().min(0).max(730),
});

export default async function ChecklistPage({ searchParams }: { searchParams: Promise<{ msg?: string }> }) {
  await requireUser(["ADMIN"]);
  const { msg } = await searchParams;
  const [items, departments] = await Promise.all([
    prisma.checklistItem.findMany({ include: { departments: { orderBy: { name: "asc" } }, _count: { select: { answers: true } } }, orderBy: [{ sort: "asc" }, { id: "asc" }] }),
    prisma.department.findMany({ orderBy: { name: "asc" } }),
  ]);

  async function save(form: FormData) {
    "use server";
    const u = await requireUser(["ADMIN"]);
    const parsed = Line.safeParse(Object.fromEntries(form));
    if (!parsed.success) redirect("/admin/onboarding/checklist?msg=invalid");
    const id = Number(form.get("id")) || null;
    const everyone = form.get("everyone") !== "no";
    const deptIds = everyone ? [] : form.getAll("departments").map(Number).filter(Boolean);
    if (!everyone && deptIds.length === 0) redirect("/admin/onboarding/checklist?msg=dept");
    const { kind, ...rest } = parsed.data;
    const data = {
      ...rest, everyone, newOnly: form.get("newOnly") === "on", required: form.get("required") === "on", ...(form.has("active") ? { active: form.get("active") === "on" } : {}),
      hasExpiry: kind !== "TASK" && form.get("hasExpiry") === "on",
    };
    const link = deptIds.map((x) => ({ id: x }));
    try {
      // What a line is (paper, letter, step) stays fixed, because answers already given depend on it.
      const row = id
        ? await prisma.checklistItem.update({ where: { id }, data: { ...data, departments: { set: link } } })
        : await prisma.checklistItem.create({ data: { ...data, kind, sort: ((await prisma.checklistItem.aggregate({ _max: { sort: true } }))._max.sort ?? 0) + 10, departments: { connect: link } } });
      await audit(u.id, id ? "update" : "create", "ChecklistItem", row.id);
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") redirect("/admin/onboarding/checklist?msg=same");
      throw e;
    }
    revalidatePath("/admin/onboarding/checklist");
    redirect("/admin/onboarding/checklist?msg=saved");
  }

  const fields = (i?: (typeof items)[number]) => (
    <form action={save} className="fields">
      {i ? <><input type="hidden" name="id" value={i.id} /><input type="hidden" name="kind" value={i.kind} /></> : (
        <label>What it is<select name="kind">{Object.entries(KIND).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select></label>
      )}
      <label>Name<input name="title" defaultValue={i?.title} required maxLength={100} /></label>
      <label>Days to finish<input name="dueDays" type="number" min={0} max={730} defaultValue={i?.dueDays ?? 7} required /></label>
      <label className="full">Help text<input name="help" defaultValue={i?.help} maxLength={500} /></label>
      <AudienceFields everyone={i?.everyone ?? true} departmentIds={i?.departments.map((d) => d.id) ?? []} departments={departments} />
      <div className="full checks">
        <label><input type="checkbox" name="required" defaultChecked={i?.required ?? true} />Must have</label>
        <label><input type="checkbox" name="newOnly" defaultChecked={i?.newOnly} />New joiners only</label>
        {i?.kind !== "TASK" && <label><input type="checkbox" name="hasExpiry" defaultChecked={i?.hasExpiry} />Has an end date</label>}
      </div>
      <div className="full form-actions">
        <button type="submit" className={i ? "secondary" : undefined}>{i ? "Save" : "Add to checklist"}</button>
        {i && <button type="submit" name="active" value={i.active ? "off" : "on"} className={i.active ? "danger" : "secondary"}>{i.active ? "Stop asking for this" : "Ask for this again"}</button>}
      </div>
    </form>
  );

  return (
    <>
      <PageHead title="Checklist" sub="What each person has to give, get and be shown. A change shows on everyone's list at once." />
      <OnboardingTabs at="/checklist" />
      {msg === "saved" && <Alert>Saved.</Alert>}
      {msg === "invalid" && <Alert kind="error">Please give it a name, and between 0 and 730 days.</Alert>}
      {msg === "dept" && <Alert kind="error">Tick at least one department, or choose Everyone.</Alert>}
      {msg === "same" && <Alert kind="error">There is already a line with that name.</Alert>}

      {(Object.keys(KIND) as ChecklistKind[]).map((k) => (
        <div className="card" key={k}>
          <CardHead icon={KIND[k].icon} title={KIND[k].label} />
          <p className="sub">{KIND[k].sub}</p>
          <div className="list">
            {items.filter((i) => i.kind === k).map((i) => (
              <details key={i.id} className={`edit-line ${i.active ? "" : "off"}`}>
                <summary>
                  <span className="grow"><b>{i.title}</b><small>{i.newOnly ? "New joiners, " : ""}{i.required ? "must have" : "optional"}, {i.dueDays} day{i.dueDays === 1 ? "" : "s"}{i.hasExpiry ? ", has an end date" : ""}{i.active ? "" : ", not asked for"}</small></span>
                  {audienceLabel(i) ? <span className={`badge plain ${i.everyone ? "" : "s-LEAVE"}`}>{audienceLabel(i)}</span> : <span className="badge s-PENDING">Choose a department</span>}
                </summary>
                {fields(i)}
              </details>
            ))}
          </div>
        </div>
      ))}
      <div className="card" id="add"><CardHead icon="plus" title="Add a line" />{fields()}</div>
    </>
  );
}
