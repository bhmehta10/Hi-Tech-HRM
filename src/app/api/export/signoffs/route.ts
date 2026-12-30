import { currentUser } from "@/lib/server/auth";
import { prisma } from "@/lib/server/db";
import { audit } from "@/lib/server/audit";
import { istDateString, istTimeString, todayIst } from "@/lib/domain/time";

export const dynamic = "force-dynamic";

// A name starting with = + - @ would run as a formula in Excel.
const cell = (v: string | number | null) => {
  const s = String(v ?? "");
  return `"${(/^[=+\-@\t]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`;
};

/** Every policy signature, for an inspection or audit. */
export async function GET() {
  const user = await currentUser();
  if (user?.role !== "ADMIN") return new Response("Forbidden", { status: 403 });
  const rows = await prisma.policySignoff.findMany({ include: { employee: { include: { department: true } }, version: { select: { title: true, number: true } } }, orderBy: { signedAt: "asc" } });
  await audit(user.id, "download", "PolicySignoffs");
  const lines = [
    ["Code", "Name", "Department", "Policy", "Version", "Signed on", "Time (IST)", "Typed name", "Internet address", "Document code"],
    ...rows.map((r) => [r.employee.code, r.employee.name, r.employee.department?.name ?? "", r.version.title, r.version.number, istDateString(r.signedAt), istTimeString(r.signedAt), r.signedName, r.ip, r.hash]),
  ];
  return new Response(`\uFEFF${lines.map((l) => l.map(cell).join(",")).join("\r\n")}\r\n`, {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="policy-signatures-${todayIst()}.csv"`, "Cache-Control": "no-store" },
  });
}
