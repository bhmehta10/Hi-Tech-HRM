// Outgoing email for alerts, reminders and the nightly backup.
// Two ways to send, chosen in Setup > Email:
//   M365 - Microsoft Graph with an Entra app registration (Mail.Send). Microsoft is switching off
//          password sign-in for SMTP from the end of December 2026, so this is the default.
//   SMTP - any other provider (Google Workspace, Zoho, hosting company mail) with a password.
import nodemailer from "nodemailer";
import { companyProfile } from "./company";

export interface MailAttachment { filename: string; content: Buffer; contentType?: string }
export interface Mail { to: string | string[]; subject: string; text: string; attachments?: MailAttachment[] }
export type MailResult = { ok: true } | { ok: false; error: string };

type Profile = Awaited<ReturnType<typeof companyProfile>>;

/** Graph's simple sendMail takes up to 4 MB per request, attachments included (base64 adds a third). */
export const GRAPH_ATTACHMENT_LIMIT = 2.5 * 1024 * 1024;

export function senderOf(p: Profile) {
  return (p.mailFrom || p.smtpUser || "").trim();
}

/** True once enough is filled in to try sending. */
export function mailConfigured(p: Profile) {
  if (!senderOf(p)) return false;
  return p.mailMethod === "SMTP" ? !!(p.smtpHost && p.smtpUser && p.smtpPass) : !!(p.msTenantId && p.msClientId && p.msClientSecret);
}

/** The portal's own address, for links in emails. */
export function portalUrl(path = "/") {
  const d = process.env.DOMAIN;
  return d && d !== "localhost" ? `https://${d}${path}` : `http://localhost:3000${path}`;
}

const recipients = (to: string | string[]) => [...new Set((Array.isArray(to) ? to : [to]).map((s) => s.trim()).filter(Boolean))];

async function sendGraph(p: Profile, mail: Mail, to: string[]): Promise<MailResult> {
  const tokenRes = await fetch(`https://login.microsoftonline.com/${encodeURIComponent(p.msTenantId!.trim())}/oauth2/v2.0/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: p.msClientId!.trim(), client_secret: p.msClientSecret!.trim(),
      scope: "https://graph.microsoft.com/.default", grant_type: "client_credentials",
    }),
  });
  const token = (await tokenRes.json().catch(() => ({}))) as { access_token?: string; error_description?: string };
  if (!token.access_token) return { ok: false, error: `Microsoft sign-in failed: ${token.error_description?.split("\r\n")[0] ?? tokenRes.status}` };

  const from = senderOf(p);
  const res = await fetch(`https://graph.microsoft.com/v1.0/users/${encodeURIComponent(from)}/sendMail`, {
    method: "POST",
    headers: { authorization: `Bearer ${token.access_token}`, "content-type": "application/json" },
    body: JSON.stringify({
      message: {
        subject: mail.subject,
        body: { contentType: "Text", content: mail.text },
        toRecipients: to.map((address) => ({ emailAddress: { address } })),
        attachments: (mail.attachments ?? []).map((a) => ({
          "@odata.type": "#microsoft.graph.fileAttachment",
          name: a.filename, contentType: a.contentType ?? "application/octet-stream", contentBytes: a.content.toString("base64"),
        })),
      },
      saveToSentItems: false,
    }),
  });
  if (res.ok) return { ok: true };
  const err = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
  return { ok: false, error: `Microsoft refused the email: ${err.error?.message ?? res.status}` };
}

async function sendSmtp(p: Profile, mail: Mail, to: string[]): Promise<MailResult> {
  const port = p.smtpPort ?? 587;
  const transport = nodemailer.createTransport({
    host: p.smtpHost!, port, secure: port === 465, auth: { user: p.smtpUser!, pass: p.smtpPass! },
    connectionTimeout: 20_000,
  });
  await transport.sendMail({ from: `"${p.name}" <${senderOf(p)}>`, to, subject: mail.subject, text: mail.text, attachments: mail.attachments });
  return { ok: true };
}

/** Sends one email. Never throws: a failure is logged and returned, so a request still goes through. */
export async function sendMail(mail: Mail, profile?: Profile): Promise<MailResult> {
  const p = profile ?? (await companyProfile());
  const to = recipients(mail.to);
  if (to.length === 0) return { ok: false, error: "No email address to send to." };
  if (!mailConfigured(p)) return { ok: false, error: "Email is not set up yet (Setup > Email)." };
  try {
    const r = p.mailMethod === "SMTP" ? await sendSmtp(p, mail, to) : await sendGraph(p, mail, to);
    if (!r.ok) console.error("[mail]", r.error);
    return r;
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    console.error("[mail]", error);
    return { ok: false, error };
  }
}
