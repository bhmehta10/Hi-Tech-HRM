-- AlterTable
ALTER TABLE "Shift" ADD COLUMN     "graceUsesPerMonth" INTEGER NOT NULL DEFAULT 3,
ADD COLUMN     "latestStart" TEXT,
ADD COLUMN     "permissionMinutes" INTEGER NOT NULL DEFAULT 120,
ADD COLUMN     "permissionsPerMonth" INTEGER NOT NULL DEFAULT 2;

-- AlterTable
ALTER TABLE "Employee" ADD COLUMN     "probationMonths" INTEGER NOT NULL DEFAULT 6;

-- AlterTable
ALTER TABLE "AttendanceDay" ADD COLUMN     "graceUsed" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "permissionUsed" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "LeaveType" ADD COLUMN     "active" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "LeaveLedger" ADD COLUMN     "expiresOn" DATE;

-- AlterTable
ALTER TABLE "LeaveRequest" ADD COLUMN     "flags" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "halfDay" TEXT;

-- CreateTable
CREATE TABLE "CompOffClaim" (
    "id" SERIAL NOT NULL,
    "employeeId" INTEGER NOT NULL,
    "date" DATE NOT NULL,
    "days" DECIMAL(3,1) NOT NULL,
    "reason" TEXT NOT NULL,
    "status" "RequestStatus" NOT NULL DEFAULT 'PENDING',
    "approverId" INTEGER,
    "decidedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CompOffClaim_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CompOffClaim_employeeId_date_key" ON "CompOffClaim"("employeeId", "date");

-- AddForeignKey
ALTER TABLE "CompOffClaim" ADD CONSTRAINT "CompOffClaim_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CompOffClaim" ADD CONSTRAINT "CompOffClaim_approverId_fkey" FOREIGN KEY ("approverId") REFERENCES "Employee"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Data: Hi-Tech leave & attendance policy (confirmed 1 Dec 2026)

-- Leave types: probation leave, PL 12 + SL/CL 8, comp-off, maternity, LWP.
INSERT INTO "LeaveType" ("code", "name", "annualQuota", "paid", "carryForward", "active") VALUES
  ('PROB', 'Probation leave', 6, true, false, true),
  ('PL', 'Paid leave', 12, true, false, true),
  ('SLCL', 'Sick/casual leave', 8, true, false, true),
  ('CO', 'Comp-off', 0, true, false, true),
  ('ML', 'Maternity leave', 0, true, false, true),
  ('LWP', 'Leave without pay', 0, false, false, true)
ON CONFLICT ("code") DO UPDATE SET
  "name" = EXCLUDED."name", "annualQuota" = EXCLUDED."annualQuota", "paid" = EXCLUDED."paid",
  "carryForward" = EXCLUDED."carryForward", "active" = true;

-- The starter types are replaced by the policy's types; kept for history.
UPDATE "LeaveType" SET "active" = false WHERE "code" IN ('CL', 'SL', 'EL');

-- Flexi shifts: first punch 8:30-10:30 (Accounts 8:30-11:45), 8 h 30 min from first punch.
INSERT INTO "Shift" ("name", "startTime", "endTime", "graceMinutes", "fullDayMinutes", "halfDayMinutes",
  "otThresholdMinutes", "weeklyOffs", "latestStart", "permissionMinutes", "permissionsPerMonth", "graceUsesPerMonth") VALUES
  ('Flexi', '08:30', '19:00', 10, 510, 255, 0, ARRAY[0], '10:30', 120, 2, 3),
  ('Flexi Accounts', '08:30', '20:15', 10, 510, 255, 0, ARRAY[0], '11:45', 120, 2, 3)
ON CONFLICT ("name") DO NOTHING;

-- Everyone on the starter "General" shift moves to Flexi; move the Accounts team to "Flexi Accounts" in Setup.
UPDATE "Employee" SET "shiftId" = (SELECT "id" FROM "Shift" WHERE "name" = 'Flexi')
WHERE "shiftId" IN (SELECT "id" FROM "Shift" WHERE "name" = 'General');

-- 2027 holidays (Maharashtra), as confirmed.
INSERT INTO "Holiday" ("date", "name") VALUES
  ('2027-01-26', 'Republic Day'),
  ('2027-03-22', 'Holi (Dhulivandan)'),
  ('2027-04-07', 'Gudi Padwa'),
  ('2027-05-01', 'Maharashtra Day'),
  ('2027-08-15', 'Independence Day'),
  ('2027-09-04', 'Ganesh Chaturthi'),
  ('2027-10-02', 'Gandhi Jayanti'),
  ('2027-10-09', 'Dussehra'),
  ('2027-10-28', 'Narak Chaturdashi'),
  ('2027-10-29', 'Diwali (Lakshmi Puja)'),
  ('2027-10-30', 'Diwali (Balipratipada)')
ON CONFLICT ("date") DO NOTHING;
