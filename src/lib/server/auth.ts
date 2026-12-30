import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { jwtVerify, SignJWT } from "jose";
import bcrypt from "bcryptjs";
import { createHash } from "node:crypto";
import { cache } from "react";
import { prisma } from "./db";
import { ensureLoginNames } from "./login-names";
import { audit } from "./audit";
import { clearTries, countTry } from "./sign-in-limit";
import { normaliseLoginName } from "@/lib/domain/login-name";
import type { Role } from "@prisma/client";

const COOKIE = "hrm_session";
// HR admins sign in again every 12 hours. Staff stay signed in on their phone for 30 days,
// so the app opens straight to Home like any other app.
const ADMIN_MAX_AGE = 60 * 60 * 12;
const STAFF_MAX_AGE = 60 * 60 * 24 * 30;

function secret() {
  const s = process.env.SESSION_SECRET;
  if (!s || s.length < 32) throw new Error("SESSION_SECRET must be set to at least 32 characters");
  return new TextEncoder().encode(s);
}

export interface SessionUser {
  id: number;
  name: string;
  role: Role;
  /** Signed in with a password set by HR: must choose their own before using the portal */
  mustChangePassword: boolean;
}

export const MIN_PASSWORD = 8;

/** A short fingerprint of the stored password: when HR resets it (or the person changes it), older sign-ins stop working. */
function passwordStamp(passwordHash: string) {
  return createHash("sha256").update(passwordHash).digest("base64url").slice(0, 12);
}

async function startSession(emp: { id: number; name: string; role: Role; mustChangePassword: boolean; passwordHash: string }) {
  const MAX_AGE = emp.role === "ADMIN" ? ADMIN_MAX_AGE : STAFF_MAX_AGE;
  const token = await new SignJWT({ name: emp.name, role: emp.role, pv: passwordStamp(emp.passwordHash), ...(emp.mustChangePassword ? { pw: 1 } : {}) })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(String(emp.id))
    .setIssuedAt()
    .setExpirationTime(`${MAX_AGE}s`)
    .sign(secret());
  (await cookies()).set(COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.COOKIE_SECURE === "true",
    maxAge: MAX_AGE,
    path: "/",
  });
}

export type LoginResult = "ok" | "wrong" | "locked";

/** Signs in with a login name (first name), employee code or email, ignoring capital letters.
 *  Too many wrong passwords in a row lock the login for a while; people already signed in stay signed in. */
export async function login(typed: string, password: string): Promise<LoginResult> {
  const id = typed.trim();
  if (!id) return "wrong";
  await ensureLoginNames();
  const loginName = normaliseLoginName(id);
  const emp = await prisma.employee.findFirst({
    where: {
      active: true,
      OR: [
        ...(loginName ? [{ loginName }] : []),
        { code: { equals: id, mode: "insensitive" as const } },
        { email: id.toLowerCase() },
      ],
    },
  });
  if (!emp) return "wrong";
  const attempt = await countTry(emp.id);
  if (attempt === "locked") return "locked";
  if (!(await bcrypt.compare(password, emp.passwordHash))) {
    if (attempt === "go") return "wrong";
    await audit(null, "login-locked", "Employee", emp.id);
    return "locked";
  }
  await clearTries(emp.id);
  await startSession(emp);
  return "ok";
}

export type ChangePasswordResult = "ok" | "wrong" | "short" | "mismatch" | "same";

/** The signed-in person replaces their password; the session is renewed without the "must change" mark. */
export async function changeOwnPassword(userId: number, current: string, next: string, confirm: string): Promise<ChangePasswordResult> {
  if (next.length < MIN_PASSWORD) return "short";
  if (next !== confirm) return "mismatch";
  const emp = await prisma.employee.findFirst({ where: { id: userId, active: true } });
  if (!emp || !(await bcrypt.compare(current, emp.passwordHash))) return "wrong";
  if (current === next) return "same";
  const updated = await prisma.employee.update({
    where: { id: userId },
    data: { passwordHash: await hashPassword(next), mustChangePassword: false },
  });
  await startSession(updated);
  return "ok";
}

const CONFIRM_COOKIE = "hrm_confirm";
const CONFIRM_MINUTES = 15;

/** Asks the signed-in person for their password again before they sign something, so a phone left
 *  unlocked is not enough. Wrong tries count towards the same lock as sign-in. */
export async function confirmPassword(userId: number, password: string): Promise<LoginResult> {
  const emp = await prisma.employee.findFirst({ where: { id: userId, active: true } });
  if (!emp || !password) return "wrong";
  const attempt = await countTry(emp.id);
  if (attempt === "locked") return "locked";
  if (!(await bcrypt.compare(password, emp.passwordHash))) return attempt === "last" ? "locked" : "wrong";
  await clearTries(emp.id);
  const token = await new SignJWT({ use: "confirm", pv: passwordStamp(emp.passwordHash) })
    .setProtectedHeader({ alg: "HS256" }).setSubject(String(emp.id)).setIssuedAt().setExpirationTime(`${CONFIRM_MINUTES}m`).sign(secret());
  (await cookies()).set(CONFIRM_COOKIE, token, { httpOnly: true, sameSite: "strict", secure: process.env.COOKIE_SECURE === "true", maxAge: CONFIRM_MINUTES * 60, path: "/" });
  return "ok";
}

/** True for a few minutes after confirmPassword, so signing several policies asks only once. */
export async function recentlyConfirmed(userId: number) {
  const token = (await cookies()).get(CONFIRM_COOKIE)?.value;
  if (!token) return false;
  try {
    const { payload } = await jwtVerify(token, secret());
    const emp = await prisma.employee.findUnique({ where: { id: userId }, select: { passwordHash: true } });
    return payload.use === "confirm" && payload.sub === String(userId) && payload.pv === passwordStamp(emp?.passwordHash ?? "");
  } catch {
    return false;
  }
}

export async function logout() {
  (await cookies()).delete(COOKIE);
  (await cookies()).delete(CONFIRM_COOKIE);
}

/** The signed-in person, checked against the database once per request: someone switched off,
 *  given a new role, or whose password was reset is signed out even on a 30-day phone sign-in. */
export const currentUser = cache(async (): Promise<SessionUser | null> => {
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return null;
  let payload;
  try {
    ({ payload } = await jwtVerify(token, secret()));
  } catch {
    return null;
  }
  const emp = await prisma.employee.findUnique({ where: { id: Number(payload.sub) }, select: { active: true, role: true, passwordHash: true } });
  if (!emp || !emp.active || emp.role !== payload.role) return null;
  if (typeof payload.pv === "string" && payload.pv !== passwordStamp(emp.passwordHash)) return null;
  return { id: Number(payload.sub), name: String(payload.name), role: payload.role as Role, mustChangePassword: payload.pw === 1 };
});

export async function requireUser(roles?: Role[]): Promise<SessionUser> {
  const user = await currentUser();
  if (!user) redirect("/login");
  if (user.mustChangePassword) redirect("/password");
  if (roles && !roles.includes(user.role)) redirect("/");
  return user;
}

export function hashPassword(password: string) {
  return bcrypt.hash(password, 10);
}
