// Creates the default shift, leave types and the first admin login.
// Run once after the first migration: npm run db:seed
import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";

const prisma = new PrismaClient();

async function main() {
  // Hi-Tech flexi timing (also created by the leave-policy migration).
  const shift = await prisma.shift.upsert({
    where: { name: "Flexi" },
    create: {
      name: "Flexi", startTime: "08:30", endTime: "19:00", latestStart: "10:30", graceMinutes: 10,
      fullDayMinutes: 510, halfDayMinutes: 255, otThresholdMinutes: 0, weeklyOffs: [0],
      permissionMinutes: 120, permissionsPerMonth: 2, graceUsesPerMonth: 3,
    },
    update: {},
  });

  // Hi-Tech leave policy (see src/lib/domain/leave-policy.ts).
  const leaveTypes = [
    { code: "PROB", name: "Probation leave", annualQuota: 6, paid: true, carryForward: false },
    { code: "PL", name: "Paid leave", annualQuota: 12, paid: true, carryForward: false },
    { code: "SLCL", name: "Sick/casual leave", annualQuota: 8, paid: true, carryForward: false },
    { code: "CO", name: "Comp-off", annualQuota: 0, paid: true, carryForward: false },
    { code: "ML", name: "Maternity leave", annualQuota: 0, paid: true, carryForward: false },
    { code: "LWP", name: "Leave without pay", annualQuota: 0, paid: false, carryForward: false },
  ];
  for (const t of leaveTypes) await prisma.leaveType.upsert({ where: { code: t.code }, create: t, update: {} });

  const code = process.env.ADMIN_CODE ?? "ADMIN";
  const password = process.env.ADMIN_PASSWORD;
  if (!password || password.length < 8) throw new Error("Set ADMIN_PASSWORD (8+ characters) before seeding");
  await prisma.employee.upsert({
    where: { code },
    create: {
      code, name: process.env.ADMIN_NAME ?? "HR Admin", role: "ADMIN",
      passwordHash: await bcrypt.hash(password, 10), mustChangePassword: false, noChecklist: true,
      joinDate: new Date(`${new Date().getFullYear()}-01-01T00:00:00Z`), shiftId: shift.id,
    },
    update: {},
  });
  console.log(`Seeded. Sign in as ${code}.`);
}

main().finally(() => prisma.$disconnect());
