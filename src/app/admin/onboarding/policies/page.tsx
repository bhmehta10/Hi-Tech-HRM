import Link from "next/link";
import { redirect } from "next/navigation";
import { Prisma } from "@prisma/client";
import { requireUser } from "@/lib/server/auth";
import { prisma } from "@/lib/server/db";
import { audit } from "@/lib/server/audit";
import { checklists } from "@/lib/server/onboarding";
import { blanksIn } from "@/lib/domain/onboarding";
import { audienceLabel, OnboardingTabs } from "@/components/onboarding";
import { Alert, CardHead, Empty, PageHead } from "@/components/ui";

export const dynamic = "force-dynamic";

export default async function PoliciesPage({ searchParams }: { searchParams: Promise<{ msg?: string }> }) {
  await requireUser(["ADMIN"]);
  const { msg } = await searchParams;
  const [policies, lists] = await Promise.all([
    prisma.policy.findMany({ include: { departments: { orderBy: { name: "asc" } }, versions: { orderBy: { number: "desc" } } }, orderBy: [{ active: "desc" }, { sort: "asc" }, { id: "asc" }] }),
    checklists(),
  ]);

  async function add(form: FormData) {
    "use server";
    const u = await requireUser(["ADMIN"]);
    const title = String(form.get("title") ?? "").trim().slice(0, 100);
    if (title.length < 2) redirect("/admin/onboarding/policies?msg=invalid");
    let id: number;
    try {
      const max = await prisma.policy.aggregate({ _max: { sort: true } });
      ({ id } = await prisma.policy.create({ data: { title, sort: (max._max.sort ?? 0) + 10, versions: { create: { number: 1, title, body: "" } } } }));
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") redirect("/admin/onboarding/policies?msg=same");
      throw e;
    }
    await audit(u.id, "create", "Policy", id);
    redirect(`/admin/onboarding/policies/${id}`);
  }

  return (
    <>
      <PageHead title="Policies" sub="Write or upload a policy, choose who it is for, publish it, and see who has signed.">
        <a href="/api/export/signoffs" className="btn secondary">Download signatures</a>
      </PageHead>
      <OnboardingTabs at="/policies" />
      {msg === "invalid" && <Alert kind="error">Please give the policy a name.</Alert>}
      {msg === "same" && <Alert kind="error">There is already a policy with that name.</Alert>}
      <div className="card">
        <CardHead icon="shield" title="All policies" />
        <p className="sub">Drafts are a starting point, not legal advice. Have the Director read each one, and your lawyer or CA check the POSH, privacy and confidentiality ones, before you publish.</p>
        <div className="list">
          {policies.map((p) => {
            const live = p.versions.find((v) => v.publishedAt), draft = p.versions[0]?.publishedAt ? undefined : p.versions[0];
            const must = live ? lists.flatMap((c) => c.policies.filter((x) => x.versionId === live.id)) : [];
            const blanks = draft ? blanksIn(draft.body).length : 0;
            return (
              <div key={p.id} className="onb-row">
                <div className="grow">
                  <b>{p.title}</b>
                  <div className="muted">
                    {audienceLabel(p) || "No department chosen yet"}
                    {live && p.active && `. ${must.filter((x) => x.signedAt).length} of ${must.length} signed`}
                    {draft && blanks > 0 && `. ${blanks} blank${blanks === 1 ? "" : "s"} to fill in`}
                  </div>
                </div>
                {!p.active ? <span className="badge">Withdrawn</span> : live ? <span className="badge s-PRESENT">Published, version {live.number}</span> : null}
                {draft && p.active && <span className="badge s-PENDING">{live ? "New draft" : "Draft"}</span>}
                <Link href={`/admin/onboarding/policies/${p.id}`} className="btn small secondary">Open</Link>
              </div>
            );
          })}
        </div>
        {policies.length === 0 && <Empty icon="shield">No policies yet.</Empty>}
      </div>
      <div className="card">
        <CardHead icon="plus" title="Add a policy or form" />
        <form action={add} className="inline"><label className="grow">Name<input name="title" required maxLength={100} placeholder="e.g. Travel policy" /></label><button>Write it</button></form>
      </div>
    </>
  );
}
