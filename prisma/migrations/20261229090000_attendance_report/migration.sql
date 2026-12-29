-- Monthly attendance report: when each person was emailed, reminded, and said it is right
CREATE TABLE "AttendanceReport" (
    "id" SERIAL NOT NULL,
    "employeeId" INTEGER NOT NULL,
    "month" TEXT NOT NULL,
    "emailedAt" TIMESTAMP(3),
    "remindedAt" TIMESTAMP(3),
    "confirmedAt" TIMESTAMP(3),

    CONSTRAINT "AttendanceReport_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "AttendanceReport_employeeId_month_key" ON "AttendanceReport"("employeeId", "month");
ALTER TABLE "AttendanceReport" ADD CONSTRAINT "AttendanceReport_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- The last month worked out afresh for its report
ALTER TABLE "CompanyProfile" ADD COLUMN "lastReportMonth" TEXT;
