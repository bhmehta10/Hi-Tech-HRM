import "server-only";
import { prisma } from "./db";

/** Wrong passwords in a row before a login is locked, and for how long. */
export const MAX_TRIES = 5;
export const LOCK_MINUTES = 15;

/**
 * Counts a try BEFORE the password is checked, in one database statement, so many tries sent at
 * the same moment cannot get past the limit. A correct password then clears the count.
 *  - "go": check the password
 *  - "last": check it, but if it is wrong the login is now locked
 *  - "locked": don't check it. Tries while locked don't make the lock longer.
 */
export async function countTry(employeeId: number): Promise<"go" | "last" | "locked"> {
  const rows = await prisma.$queryRaw<{ locked: boolean }[]>`
    UPDATE "Employee" SET
      "failedLogins" = CASE WHEN "lockedUntil" IS NULL THEN "failedLogins" + 1 ELSE 1 END,
      "lockedUntil" = CASE WHEN "lockedUntil" IS NULL AND "failedLogins" + 1 >= ${MAX_TRIES}::int
        THEN (now() AT TIME ZONE 'UTC') + ${LOCK_MINUTES}::int * interval '1 minute' END
    WHERE "id" = ${employeeId}::int
      AND ("lockedUntil" IS NULL OR "lockedUntil" <= (now() AT TIME ZONE 'UTC'))
    RETURNING "lockedUntil" IS NOT NULL AS locked`;
  if (rows.length === 0) return "locked";
  return rows[0].locked ? "last" : "go";
}

/** After a correct password, a password reset by HR, or HR pressing Unlock. */
export async function clearTries(employeeId: number) {
  await prisma.employee.update({ where: { id: employeeId }, data: { failedLogins: 0, lockedUntil: null } });
}
