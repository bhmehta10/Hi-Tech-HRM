import { currentUser } from "@/lib/server/auth";
import { audit } from "@/lib/server/audit";
import { backupName, makeBackup } from "@/lib/server/backup";
import { todayIst } from "@/lib/domain/time";

export const dynamic = "force-dynamic";

/** A full copy of the database (gzipped SQL) for HR admins to keep off the server. */
export async function GET() {
  const user = await currentUser();
  if (user?.role !== "ADMIN") return new Response("Forbidden", { status: 403 });
  try {
    const file = await makeBackup();
    await audit(user.id, "download", "Backup");
    return new Response(new Uint8Array(file), {
      headers: { "Content-Type": "application/gzip", "Content-Disposition": `attachment; filename="${backupName(todayIst())}"` },
    });
  } catch (e) {
    return new Response(`Backup failed: ${e instanceof Error ? e.message : String(e)}`, { status: 500 });
  }
}
