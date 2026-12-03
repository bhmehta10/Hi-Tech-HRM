import "server-only";
import { prisma } from "./db";
import { assignLoginNames } from "@/lib/domain/login-name";

/** Gives a login name (first name, made unique) to everyone who has none yet. */
export async function ensureLoginNames(): Promise<void> {
  const missing = await prisma.employee.count({ where: { loginName: null } });
  if (missing === 0) return;
  const people = await prisma.employee.findMany({ select: { id: true, name: true, loginName: true } });
  for (const [id, loginName] of assignLoginNames(people)) {
    await prisma.employee.update({ where: { id }, data: { loginName } }).catch(() => undefined);
  }
}
