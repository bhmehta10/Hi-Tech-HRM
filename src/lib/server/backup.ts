// Database backup made inside the app (pg_dump, gzipped): emailed every night so a copy
// lives outside the server, and downloadable from Setup at any time.
import { spawn } from "node:child_process";
import { Readable } from "node:stream";
import { createGzip } from "node:zlib";
import { prisma } from "./db";
import { companyProfile } from "./company";
import { GRAPH_ATTACHMENT_LIMIT, mailConfigured, senderOf, sendMail } from "./mail";

/** DATABASE_URL without Prisma-only query options (pg_dump rejects ?schema=...). */
function dumpUrl() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  return url.split("?")[0];
}

const DUMP = ["--clean", "--if-exists", "--no-owner"];

/** Everything, uploaded documents included, for "Download backup". Sent as it is made, because it can be
 *  bigger than the server's memory. If pg_dump fails halfway the download breaks off instead of looking complete. */
export function fullBackupStream(): ReadableStream<Uint8Array> {
  const dump = spawn("pg_dump", [...DUMP, `--dbname=${dumpUrl()}`]);
  const gzip = createGzip();
  let stderr = "";
  dump.stderr.on("data", (d) => (stderr += d));
  dump.on("error", (e) => gzip.destroy(new Error(`Could not run pg_dump: ${e.message}`)));
  dump.stdout.pipe(gzip, { end: false });
  dump.on("close", (code) => (code === 0 ? gzip.end() : gzip.destroy(new Error(`pg_dump failed: ${stderr.trim().split("\n").pop() ?? code}`))));
  gzip.on("error", (e) => console.error("[backup]", e.message));
  gzip.on("close", () => dump.exitCode === null && dump.kill());
  return Readable.toWeb(gzip) as ReadableStream<Uint8Array>;
}

/** For the nightly email: a gzipped plain-SQL dump without the contents of uploaded documents, which would
 *  make it too big to send and would put identity papers in a mailbox. Restore with: gunzip -c file | psql */
export function makeBackup(): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const dump = spawn("pg_dump", [...DUMP, '--exclude-table-data=public."StoredFile"', `--dbname=${dumpUrl()}`]);
    const gzip = createGzip();
    const chunks: Buffer[] = [];
    let stderr = "";
    dump.stderr.on("data", (d) => (stderr += d));
    dump.on("error", (e) => reject(new Error(`Could not run pg_dump: ${e.message}`)));
    dump.stdout.pipe(gzip);
    gzip.on("data", (c: Buffer) => chunks.push(c));
    gzip.on("end", () => resolve(Buffer.concat(chunks)));
    dump.on("close", (code) => {
      if (code !== 0) reject(new Error(`pg_dump failed: ${stderr.trim().split("\n").pop() ?? code}`));
    });
  });
}

export const backupName = (date: string) => `hi-tech-hrm-backup-${date}.sql.gz`;

const size = (n: number) => (n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

/** Where the nightly backup goes: the chosen address, else the sending mailbox itself. */
export function backupRecipient(p: Awaited<ReturnType<typeof companyProfile>>) {
  return (p.backupEmail || senderOf(p)).trim();
}

/** Nightly: make a backup and email it. Runs once a day; the result is shown on Setup. */
export async function emailBackup(today: string, force = false) {
  const p = await companyProfile();
  if (!force && p.lastBackupOn === today) return;
  if (!mailConfigured(p) || !backupRecipient(p)) return;
  let note: string;
  let ok = false;
  try {
    const file = await makeBackup();
    if (p.mailMethod !== "SMTP" && file.length > GRAPH_ATTACHMENT_LIMIT) {
      note = `Backup is ${size(file.length)}, too big to email through Microsoft 365. Use "Download backup" instead.`;
    } else {
      const r = await sendMail({
        to: backupRecipient(p),
        subject: `HRM backup ${today}`,
        text: `Attached is today's copy of the HRM database (${size(file.length)}). Documents that people uploaded are not in it: use "Download backup" once a month for a full copy. Keep these emails: if the server is ever lost, the HRM can be rebuilt from the latest one.`,
        attachments: [{ filename: backupName(today), content: file, contentType: "application/gzip" }],
      }, p);
      ok = r.ok;
      note = r.ok ? `Emailed ${size(file.length)} to ${backupRecipient(p)}.` : `Could not email it: ${r.error}`;
    }
  } catch (e) {
    note = `Backup failed: ${e instanceof Error ? e.message : String(e)}`;
    console.error("[backup]", e);
  }
  // A failed attempt is retried the next night (not every 15 minutes), unless forced from Setup.
  await prisma.companyProfile.update({ where: { id: 1 }, data: { lastBackupOn: today, lastBackupNote: `${today}: ${note}` } });
  return ok;
}
