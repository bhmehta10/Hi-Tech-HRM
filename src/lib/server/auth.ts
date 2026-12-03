import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { jwtVerify, SignJWT } from "jose";
import bcrypt from "bcryptjs";
import { prisma } from "./db";
import { ensureLoginNames } from "./login-names";
import { normaliseLoginName } from "@/lib/domain/login-name";
import type { Role } from "@prisma/client";

const COOKIE = "hrm_session";
const MAX_AGE = 60 * 60 * 12; // 12 hours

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

async function startSession(emp: { id: number; name: string; role: Role; mustChangePassword: boolean }) {
  const token = await new SignJWT({ name: emp.name, role: emp.role, ...(emp.mustChangePassword ? { pw: 1 } : {}) })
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

/** Signs in with a login name (first name), employee code or email, ignoring capital letters. */
export async function login(typed: string, password: string): Promise<boolean> {
  const id = typed.trim();
  if (!id) return false;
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
  if (!emp || !(await bcrypt.compare(password, emp.passwordHash))) return false;
  await startSession(emp);
  return true;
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

export async function logout() {
  (await cookies()).delete(COOKIE);
}

export async function currentUser(): Promise<SessionUser | null> {
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, secret());
    return { id: Number(payload.sub), name: String(payload.name), role: payload.role as Role, mustChangePassword: payload.pw === 1 };
  } catch {
    return null;
  }
}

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
