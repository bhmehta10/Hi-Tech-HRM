import Link from "next/link";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { Prisma } from "@prisma/client";
import { confirmPassword, recentlyConfirmed, requireUser } from "@/lib/server/auth";
import { prisma } from "@/lib/server/db";
import { audit } from "@/lib/server/audit";
import { checklistOf, isOpenToStaff, onboardingDates, readableVersion } from "@/lib/server/onboarding";
import { sameName } from "@/lib/domain/onboarding";
import { PolicyText } from "@/components/onboarding";
import { PrintButton } from "@/components/PrintButton";
import { fmtDayYear, fmtStamp } from "@/components/format";
import { istDateString } from "@/lib/domain/time";
import { Alert, CardHead, PageHead } from "@/components/ui";
import { Icon } from "@/components/Icon";

export const dynamic = "force-dynamic";

const PROBLEM: Record<string, string> = {
  tick: "Please tick the box to say you have read it and agree.",
  name: "Type your full name exactly as it is shown here.",
  wrong: "That password is not right. Nothing was signed.",
  locked: "Too many wrong passwords. Try again in 15 minutes, or ask HR to unlock your login.",
};

export default async function PolicyPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ msg?: string; emp?: string }> }) {
  const user = await requireUser();
  const id = Number((await params).id);
  const { msg, emp } = await searchParams;
  if (!Number.isInteger(id) || id <= 0) notFound();
  const v = await readableVersion(id, user);
  if (!v) notFound();
  const me = await prisma.employee.findUniqueOrThrow({ where: { id: user.id }, select: { name: true } });

  // HR can open anyone's signed copy; everyone else only ever sees their own signature.
  const who = user.role === "ADMIN" && emp ? Number(emp) : user.id;
  const signoff = await prisma.policySignoff.findUnique({ where: { employeeId_versionId: { employeeId: Number.isInteger(who) ? who : 0, versionId: id } }, include: { employee: { select: { name: true, code: true } } } });
  const canSign = !signoff && who === user.id && isOpenToStaff(await onboardingDates()) && !!(await checklistOf(user.id))?.policies.some((p) => p.versionId === id && !p.signedAt);
  const confirmed = canSign && (await recentlyConfirmed(user.id));

  async function signIt(form: FormData) {
    "use server";
    const u = await requireUser();
    const here = `/documents/policy/${id}`;
    const person = await prisma.employee.findUniqueOrThrow({ where: { id: u.id }, select: { name: true } });
    if (form.get("agree") !== "on") redirect(`${here}?msg=tick#sign`);
    const typed = String(form.get("name") ?? "").trim();
    if (!sameName(typed, person.name)) redirect(`${here}?msg=name#sign`);
    if (!(await recentlyConfirmed(u.id))) {
      const r = await confirmPassword(u.id, String(form.get("password") ?? ""));
      if (r !== "ok") redirect(`${here}?msg=${r}#sign`);
    }
    const mine = isOpenToStaff(await onboardingDates()) ? (await checklistOf(u.id))?.policies.find((p) => p.versionId === id) : undefined;
    const version = await prisma.policyVersion.findUnique({ where: { id }, select: { hash: true } });
    if (!mine || !version?.hash) redirect("/documents?msg=changed#policies");
    if (!mine.signedAt) {
      const h = await headers();
      try {
        await prisma.policySignoff.create({
          data: {
            employeeId: u.id, versionId: id, signedName: typed, hash: version.hash,
            ip: h.get("x-forwarded-for")?.split(",")[0].trim().slice(0, 60) || null, userAgent: h.get("user-agent")?.slice(0, 300) || null,
          },
        });
        await audit(u.id, "sign", "PolicyVersion", id);
      } catch (e) {
        // Pressed twice: the first signature stands.
        if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002")) throw e;
      }
    }
    redirect("/documents?msg=signed#policies");
  }

  return (
    <>
      <PageHead title={v.title} sub={v.publishedAt ? `Version ${v.number}, published ${fmtDayYear(istDateString(v.publishedAt))}` : `Version ${v.number}, draft`}>
        <div className="row no-print">
          {signoff && <PrintButton label="Save signed copy" />}
          <Link href={user.role === "ADMIN" && who !== user.id ? `/admin/onboarding/person/${who}` : "/documents"} className="btn secondary">Back</Link>
        </div>
      </PageHead>

      <div className="card policy-sheet">
        {v.changeNote && <Alert kind="info">What changed: {v.changeNote}</Alert>}
        <PolicyText body={v.body} />
        {v.file && <p className="no-print"><a href={`/api/files/${v.file.id}`} target="_blank" rel="noreferrer" className="btn secondary"><Icon name="file" />Open {v.file.name}</a></p>}

        {signoff && (
          <div className="signed-box">
            <Icon name="shield" />
            <div>
              <b>Signed by {signoff.employee.name} ({signoff.employee.code})</b>
              <div>Typed name: {signoff.signedName}</div>
              <div>{fmtStamp(signoff.signedAt)}, {fmtDayYear(istDateString(signoff.signedAt))}{signoff.ip ? `, from ${signoff.ip}` : ""}</div>
              <small>Document code {signoff.hash.slice(0, 16)}{v.hash === signoff.hash ? "" : " (does not match this text)"}</small>
            </div>
          </div>
        )}
      </div>

      {canSign && (
        <div className="card" id="sign">
          <CardHead icon="pencil" title="Sign" />
          {msg && PROBLEM[msg] && <Alert kind="error">{PROBLEM[msg]}</Alert>}
          <form action={signIt} className="stack" style={{ maxWidth: 460 }}>
            <label className="agree"><input type="checkbox" name="agree" required /><span>I have read and understood &quot;{v.title}&quot;{v.file ? " and the attached file" : ""}, and I agree to follow it.</span></label>
            <label>Type your full name: {me.name}<input name="name" required autoComplete="off" /></label>
            {!confirmed && <label>Your HRM password, to show it is you<input name="password" type="password" required autoComplete="current-password" /></label>}
            <button type="submit"><Icon name="check" />Sign</button>
          </form>
          <p className="muted" style={{ margin: "12px 0 0" }}>We save your name, the time, and the phone or computer you signed from.</p>
        </div>
      )}
    </>
  );
}
