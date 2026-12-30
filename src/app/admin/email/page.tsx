import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireUser } from "@/lib/server/auth";
import { prisma } from "@/lib/server/db";
import { audit } from "@/lib/server/audit";
import { companyProfile } from "@/lib/server/company";
import { mailConfigured, portalUrl, senderOf, sendMail } from "@/lib/server/mail";
import { backupRecipient, emailBackup } from "@/lib/server/backup";
import { BACKUP_AT, MORNING_SUMMARY_AT } from "@/lib/server/daily-jobs";
import { CORRECTIONS_UNTIL_DAY, REPORT_AT } from "@/lib/domain/attendance-report";
import { todayIst } from "@/lib/domain/time";
import { Alert, CardHead, PageHead } from "@/components/ui";
import { Icon } from "@/components/Icon";

export const dynamic = "force-dynamic";

const email = z.string().trim().toLowerCase().email();
const back = (q: string) => redirect(`/admin/email?${q}`);

export default async function EmailPage({ searchParams }: { searchParams: Promise<{ msg?: string; err?: string }> }) {
  const user = await requireUser(["ADMIN"]);
  const { msg, err } = await searchParams;
  const p = await companyProfile();
  const ready = mailConfigured(p);
  const [admins, people] = await Promise.all([
    prisma.employee.findMany({ where: { role: "ADMIN", active: true }, orderBy: { name: "asc" } }),
    prisma.employee.findMany({ where: { active: true, role: { not: "ADMIN" } }, select: { name: true, email: true }, orderBy: { name: "asc" } }),
  ]);
  const adminsWithout = admins.filter((a) => !a.email);
  const staffWithout = people.filter((e) => !e.email);
  const me = admins.find((a) => a.id === user.id);

  async function save(form: FormData) {
    "use server";
    const u = await requireUser(["ADMIN"]);
    const s = (k: string) => String(form.get(k) ?? "").trim();
    const from = s("mailFrom");
    const backupTo = s("backupEmail");
    if ((from && !email.safeParse(from).success) || (backupTo && !email.safeParse(backupTo).success)) back("msg=bad-address");
    const port = s("smtpPort") ? Number(s("smtpPort")) : null;
    if (port !== null && (!Number.isInteger(port) || port < 1 || port > 65535)) back("msg=bad-port");
    const data: Record<string, unknown> = {
      mailMethod: s("mailMethod") === "SMTP" ? "SMTP" : "M365",
      mailFrom: from.toLowerCase() || null,
      msTenantId: s("msTenantId") || null,
      msClientId: s("msClientId") || null,
      smtpHost: s("smtpHost") || null,
      smtpPort: port,
      smtpUser: s("smtpUser") || null,
      alertsOn: form.get("alertsOn") === "on",
      backupEmail: backupTo.toLowerCase() || null,
    };
    // Secrets are never shown again: an empty box keeps the saved one.
    if (s("msClientSecret")) data.msClientSecret = s("msClientSecret");
    if (s("smtpPass")) data.smtpPass = s("smtpPass");
    await companyProfile();
    await prisma.companyProfile.update({ where: { id: 1 }, data });
    await audit(u.id, "update", "EmailSettings", 1, { mailMethod: data.mailMethod as string, mailFrom: data.mailFrom as string | null });
    revalidatePath("/admin/email");
    back("msg=saved");
  }

  async function test(form: FormData) {
    "use server";
    await requireUser(["ADMIN"]);
    const to = String(form.get("to") ?? "").trim();
    if (!email.safeParse(to).success) back("msg=bad-address");
    const r = await sendMail({
      to,
      subject: "Test email from Hi-Tech HRM",
      text: `This is a test. If you can read it, the HRM can send approval alerts, reminders and backups.\n\n${portalUrl()}`,
    });
    back(r.ok ? `msg=test-ok&err=${encodeURIComponent(to)}` : `msg=test-fail&err=${encodeURIComponent(r.error)}`);
  }

  async function backupNow() {
    "use server";
    const u = await requireUser(["ADMIN"]);
    const ok = await emailBackup(todayIst(), true);
    await audit(u.id, "email", "Backup");
    back(ok ? "msg=backup-ok" : "msg=backup-fail");
  }

  const secretNote = (saved: string | null) => (saved ? "Saved. Leave empty to keep it." : "");

  return (
    <>
      <PageHead title="Email and backup" sub="Approval alerts, reminders, the morning summary and the nightly backup." />

      {msg === "saved" && <Alert>Email settings saved. Use &quot;Send a test email&quot; below to check them.</Alert>}
      {msg === "bad-address" && <Alert kind="error">One of the email addresses doesn&apos;t look right.</Alert>}
      {msg === "bad-port" && <Alert kind="error">The port must be a number such as 587.</Alert>}
      {msg === "test-ok" && <Alert>Test email sent to {err}. Check that inbox (and its junk folder).</Alert>}
      {msg === "test-fail" && <Alert kind="error">The test email was not sent. {err}</Alert>}
      {msg === "backup-ok" && <Alert>Backup emailed to {backupRecipient(p)}.</Alert>}
      {msg === "backup-fail" && <Alert kind="error">The backup was not emailed. See the note under Backup.</Alert>}

      <div className="card">
        <CardHead icon="inbox" title="What gets sent">
          <span className={`badge ${ready ? "s-PRESENT" : "s-ABSENT"}`}>{ready ? (p.alertsOn ? "Email is on" : "Alerts paused") : "Not set up yet"}</span>
        </CardHead>
        <ul className="plain-list">
          <li><b>New request:</b> leave, punch correction or comp-off goes to every HR admin and the person&apos;s manager.</li>
          <li><b>Decision:</b> the person who asked hears when it is approved or rejected.</li>
          <li><b>Morning summary at {MORNING_SUMMARY_AT}</b> on working days, to HR admins: who is not in yet, who came late, who is on leave, yesterday&apos;s missed punches, waiting approvals, and whether the fingerprint machine is offline.</li>
          <li><b>Missed punch reminder:</b> each person with a missed punch the day before gets their own email asking them to correct it.</li>
          <li><b>Monthly attendance report</b> on the 1st at {REPORT_AT}: each person gets their own last month, with missed punches, late marks, half days and absences on top. Anyone who has not answered gets a reminder on the {CORRECTIONS_UNTIL_DAY}rd.</li>
          <li><b>Documents and policies:</b> each person hears when a document is sent back or a new policy needs signing, and gets a list of what is still open on Mondays. HR gets a summary.</li>
          <li><b>Backup</b> of the HRM every night after {BACKUP_AT}, without the documents people uploaded.</li>
        </ul>
        {adminsWithout.length > 0 && (
          <Alert kind="warn">
            {adminsWithout.map((a) => a.name).join(", ")} {adminsWithout.length === 1 ? "has" : "have"} no email address, so alerts can&apos;t reach them.
            Add it on the <a href="/admin/employees#terms">Employees</a> page.
          </Alert>
        )}
        {staffWithout.length > 0 && (
          <p className="muted" style={{ marginBottom: 0 }}>
            {staffWithout.length} of {people.length} staff have no email address, so they won&apos;t get decisions or reminders by email: {staffWithout.map((e) => e.name).join(", ")}. Add addresses on the <a href="/admin/employees#terms">Employees</a> page.
          </p>
        )}
      </div>

      <form action={save} className="card">
        <CardHead icon="settings" title="Sending account" />
        <div className="fields">
          <label>Send from<input name="mailFrom" type="email" defaultValue={p.mailFrom ?? ""} placeholder="accounts@hitechchemicals.in" /></label>
          <label>Mail provider
            <select name="mailMethod" defaultValue={p.mailMethod}>
              <option value="M365">Microsoft 365 (recommended for hitechchemicals.in)</option>
              <option value="SMTP">Other provider (SMTP)</option>
            </select>
          </label>
          <label className="check"><input type="checkbox" name="alertsOn" defaultChecked={p.alertsOn} />Send alerts and the morning summary</label>
        </div>

        <h3 className="sub-head">Microsoft 365</h3>
        <p className="sub">Microsoft is switching off password sign-in for sending mail from apps at the end of December 2026, so the HRM uses a Microsoft &quot;app registration&quot; instead. Whoever looks after your Microsoft 365 can make one in about 10 minutes with the steps below, then type the three values here.</p>
        <div className="fields">
          <label>Directory (tenant) ID<input name="msTenantId" defaultValue={p.msTenantId ?? ""} autoComplete="off" spellCheck={false} /></label>
          <label>Application (client) ID<input name="msClientId" defaultValue={p.msClientId ?? ""} autoComplete="off" spellCheck={false} /></label>
          <label>Client secret value<input name="msClientSecret" type="password" placeholder={secretNote(p.msClientSecret)} autoComplete="new-password" /></label>
        </div>
        <details className="howto">
          <summary>How to make the app registration (for your Microsoft 365 admin)</summary>
          <ol>
            <li>Sign in to <a href="https://entra.microsoft.com" target="_blank" rel="noreferrer">entra.microsoft.com</a> as a Microsoft 365 admin. Go to <b>App registrations</b> and click <b>New registration</b>.</li>
            <li>Name it <b>Hi-Tech HRM</b>, keep &quot;Accounts in this organizational directory only&quot;, and click <b>Register</b>.</li>
            <li>On the Overview page copy the <b>Application (client) ID</b> and <b>Directory (tenant) ID</b> into the boxes above.</li>
            <li>Open <b>Certificates &amp; secrets</b>, click <b>New client secret</b>, choose 24 months, and copy the <b>Value</b> (not the Secret ID) into &quot;Client secret value&quot;. Note the expiry date: a new secret is needed then.</li>
            <li>Open <b>API permissions</b>, click <b>Add a permission</b>, choose <b>Microsoft Graph</b>, then <b>Application permissions</b>, tick <b>Mail.Send</b> and add it. Then click <b>Grant admin consent</b>.</li>
            <li>Optional but wise: ask your admin to limit the app to the sending mailbox only (Exchange &quot;RBAC for Applications&quot;), so it cannot send as anyone else.</li>
          </ol>
        </details>

        <details className="howto" open={p.mailMethod === "SMTP"}>
          <summary>Other provider (SMTP) settings</summary>
          <p className="sub">Only if the mailbox is not on Microsoft 365. Google Workspace: server smtp.gmail.com, port 465, and an app password. Most hosting companies: port 465 or 587.</p>
          <div className="fields">
            <label>Server<input name="smtpHost" defaultValue={p.smtpHost ?? ""} placeholder="smtp.example.com" autoComplete="off" /></label>
            <label>Port<input name="smtpPort" type="number" defaultValue={p.smtpPort ?? ""} placeholder="587" /></label>
            <label>Username<input name="smtpUser" defaultValue={p.smtpUser ?? ""} autoComplete="off" /></label>
            <label>Password<input name="smtpPass" type="password" placeholder={secretNote(p.smtpPass)} autoComplete="new-password" /></label>
          </div>
        </details>

        <h3 className="sub-head">Backup</h3>
        <div className="fields">
          <label>Email the nightly backup to<input name="backupEmail" type="email" defaultValue={p.backupEmail ?? ""} placeholder={senderOf(p) || "Same as the sending address"} /></label>
        </div>
        <div className="row" style={{ marginTop: 14 }}><span className="spacer" /><button>Save email settings</button></div>
      </form>

      <div className="cols">
        <form action={test} className="card">
          <CardHead icon="check" title="Send a test email" />
          <p className="sub">Save the settings first, then send a test to make sure they work.</p>
          <div className="fields">
            <label>Send to<input name="to" type="email" required defaultValue={me?.email ?? senderOf(p)} /></label>
            <button className="secondary" disabled={!ready}>Send test</button>
          </div>
        </form>

        <div className="card">
          <CardHead icon="shield" title="Backup" />
          <p className="sub">A full copy of the HRM (employees, punches, leave, salary). Keep the emails or downloads somewhere other than the server, such as the office PC.</p>
          <p style={{ margin: "0 0 12px" }}>{p.lastBackupNote ? <>Last nightly backup: {p.lastBackupNote}</> : <span className="muted">No backup has been emailed yet.</span>}</p>
          <div className="row">
            <p className="muted" style={{ flex: "1 0 100%", margin: 0 }}>Download backup holds everything, including uploaded documents. Take one every month and keep it somewhere safe and private.</p>
            <a className="btn" href="/api/export/backup"><Icon name="download" />Download backup</a>
            <form action={backupNow}><button className="secondary" disabled={!ready}><Icon name="upload" />Email a backup now</button></form>
          </div>
        </div>
      </div>
    </>
  );
}
