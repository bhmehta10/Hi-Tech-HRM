import { currentUser } from "@/lib/server/auth";
import { audit } from "@/lib/server/audit";
import { backupName, fullBackupStream } from "@/lib/server/backup";
import { todayIst } from "@/lib/domain/time";

export const dynamic = "force-dynamic";

/** A full copy of the database (gzipped SQL) for HR admins to keep off the server. */
export async function GET() {
  const user = await currentUser();
  if (user?.role !== "ADMIN") return new Response("Forbidden", { status: 403 });
  await audit(user.id, "download", "Backup");
  return new Response(fullBackupStream(), {
    headers: { "Content-Type": "application/gzip", "Content-Disposition": `attachment; filename="${backupName(todayIst())}"`, "Cache-Control": "no-store" },
  });
}
