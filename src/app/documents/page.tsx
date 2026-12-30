import Link from "next/link";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/server/auth";
import { prisma } from "@/lib/server/db";
import { checklistOf, isOpenToStaff, onboardingDates, saveUpload, type Entry } from "@/lib/server/onboarding";
import { canUpload, isOpen } from "@/lib/domain/onboarding";
import { Files, Progress, StateBadge, UPLOAD_PROBLEM } from "@/components/onboarding";
import { UploadForm } from "@/components/UploadForm";
import { fmtDay, fmtDayYear, fmtStamp } from "@/components/format";
import { Alert, CardHead, Empty, PageHead } from "@/components/ui";

export const dynamic = "force-dynamic";

export default async function DocumentsPage({ searchParams }: { searchParams: Promise<{ msg?: string }> }) {
  const user = await requireUser();
  const { msg } = await searchParams;
  const head = <PageHead title="Documents and policies" sub="Your papers for HR, and the company policies to read and sign." />;
  const list = isOpenToStaff(await onboardingDates()) ? await checklistOf(user.id) : null;
  if (!list) return <>{head}<div className="card"><Empty icon="file">Nothing to do here yet. HR will tell you when it opens.</Empty></div></>;

  async function upload(form: FormData) {
    "use server";
    const u = await requireUser();
    if (!isOpenToStaff(await onboardingDates())) redirect("/documents");
    const problem = await saveUpload(u.id, false, u.id, Number(form.get("itemId")), form);
    revalidatePath("/documents");
    redirect(`/documents?msg=${problem ?? "sent"}`);
  }

  const papers = list.entries.filter((x) => x.kind === "UPLOAD");
  const order = (x: Entry) => (isOpen(x.state) ? (x.required ? 0 : 1) : x.state === "expiring" ? 1 : 2);
  const sorted = [...papers].sort((a, b) => order(a) - order(b));
  const fromCompany = list.entries.filter((x) => x.kind === "ISSUE" && x.answer && x.answer.files.length > 0);
  const old = await prisma.policySignoff.findMany({
    where: { employeeId: user.id, versionId: { notIn: list.policies.map((p) => p.versionId) } },
    include: { version: { select: { title: true, number: true } } }, orderBy: { signedAt: "desc" },
  });
  const policies = [...list.policies].sort((a, b) => Number(!!a.signedAt) - Number(!!b.signedAt));

  return (
    <>
      {head}
      {msg === "sent" && <Alert>Sent to HR to check.</Alert>}
      {msg === "changed" && <Alert kind="warn">That policy was changed or withdrawn while you were reading. Please see the list below.</Alert>}
      {msg === "signed" && <Alert>Signed. Thank you.</Alert>}
      {msg && msg in UPLOAD_PROBLEM && <Alert kind="error">{UPLOAD_PROBLEM[msg as keyof typeof UPLOAD_PROBLEM]}</Alert>}

      <div className="card">
        <CardHead icon="check" title={list.mine === 0 ? "You are up to date" : `${list.mine} thing${list.mine === 1 ? "" : "s"} for you to do`}>
          {list.overdue > 0 && list.mine > 0 && <span className="badge s-ABSENT">Some are late</span>}
        </CardHead>
        <Progress done={list.done} total={list.total} />
        <p className="muted" style={{ margin: "8px 0 0" }}>{list.done} of {list.total} finished, counting the steps HR does. Only you and HR can see your papers.</p>
      </div>

      <div className="card" id="policies">
        <CardHead icon="shield" title="Policies to read and sign" />
        {policies.length === 0 ? <p className="muted">None right now.</p> : (
          <div className="list">
            {policies.map((p) => (
              <div key={p.versionId} className="onb-row">
                <div className="grow">
                  <b>{p.title}</b>
                  <div className="muted">{p.signedAt ? `Signed ${fmtStamp(p.signedAt)}` : `Sign by ${fmtDay(p.due)}`}{!p.signedAt && p.number > 1 ? ". This is a new version." : ""}</div>
                </div>
                {p.signedAt ? <StateBadge state="done" /> : p.overdue && <StateBadge state="todo" overdue />}
                <Link href={`/documents/policy/${p.versionId}`} className={`btn small ${p.signedAt ? "secondary" : ""}`}>{p.signedAt ? "View" : "Read and sign"}</Link>
              </div>
            ))}
          </div>
        )}
        {old.length > 0 && (
          <details className="howto">
            <summary>Older versions I signed</summary>
            <ul className="plain-list" style={{ marginTop: 8 }}>{old.map((s) => <li key={s.id}><Link href={`/documents/policy/${s.versionId}`}>{s.version.title}, version {s.version.number}</Link></li>)}</ul>
          </details>
        )}
      </div>

      <div className="card" id="papers">
        <CardHead icon="upload" title="My papers" />
        <p className="sub">Take a clear photo or choose a PDF. For a card with two sides, choose both photos together.</p>
        <div className="list">
          {sorted.map((x) => (
            <div key={x.itemId} className="onb-row">
              <div className="grow">
                <b>{x.title}</b>{!x.required && <span className="muted"> (if you have it)</span>}
                {x.state !== "done" && x.state !== "waived" && x.help && <div className="muted">{x.help}</div>}
                {x.state === "again" && x.answer?.note && <div className="error">HR says: {x.answer.note}</div>}
                {isOpen(x.state) && x.required && <div className="muted">{x.state === "expired" ? "Ran out on" : "Due"} {fmtDay(x.due)}</div>}
                {x.answer?.expiresOn && x.state !== "expired" && <div className="muted">Valid until {fmtDayYear(x.answer.expiresOn)}</div>}
                {x.answer && <Files files={x.answer.files} />}
              </div>
              {(x.required || x.answer) && <StateBadge state={x.state} overdue={x.overdue} />}
              {canUpload(x.state) && (
                x.state === "checking"
                  ? <details className="full-row"><summary className="muted">Sent the wrong file?</summary><UploadForm action={upload} itemId={x.itemId} title={x.title} hasExpiry={x.hasExpiry} label="Replace" /></details>
                  : <div className="full-row"><UploadForm key={x.answer?.uploadedAt.getTime() ?? 0} action={upload} itemId={x.itemId} title={x.title} hasExpiry={x.hasExpiry} /></div>
              )}
            </div>
          ))}
        </div>
        {papers.length === 0 && <Empty icon="file">No papers needed.</Empty>}
      </div>

      {fromCompany.length > 0 && (
        <div className="card">
          <CardHead icon="download" title="From the company" />
          <div className="list">
            {fromCompany.map((x) => <div key={x.itemId} className="onb-row"><div className="grow"><b>{x.title}</b><Files files={x.answer!.files} /></div></div>)}
          </div>
        </div>
      )}
    </>
  );
}
