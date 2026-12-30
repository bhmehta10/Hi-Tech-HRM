import { currentUser } from "@/lib/server/auth";
import { prisma } from "@/lib/server/db";
import { audit } from "@/lib/server/audit";
import { readableVersion } from "@/lib/server/onboarding";

export const dynamic = "force-dynamic";

/** An uploaded document (its owner and HR admins only) or the PDF of a policy the person may read. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await currentUser();
  if (!user || user.mustChangePassword) return new Response("Forbidden", { status: 403 });
  const id = Number((await params).id);
  const missing = new Response("Not found", { status: 404 });
  if (!Number.isInteger(id) || id <= 0 || id > 2147483647) return missing;
  const f = await prisma.storedFile.findUnique({ where: { id }, omit: { data: true }, include: { employeeItem: { select: { id: true, employeeId: true } } } });
  if (!f) return missing;
  if (f.employeeItem) {
    const own = f.employeeItem.employeeId === user.id;
    if (!own && user.role !== "ADMIN") return missing;
    if (!own) await audit(user.id, "view", "EmployeeItem", f.employeeItem.id, { file: f.id });
  } else if (!f.policyVersionId || !(await readableVersion(f.policyVersionId, user))) return missing;
  const { data } = await prisma.storedFile.findUniqueOrThrow({ where: { id }, select: { data: true } });
  return new Response(data, {
    headers: {
      "Content-Type": f.mime, "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(f.name)}`,
      "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
    },
  });
}
