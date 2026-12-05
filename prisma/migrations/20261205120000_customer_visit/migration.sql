-- Customer visits (on duty out of office) for salespeople, and the per-day visit mark.
ALTER TABLE "AttendanceDay" ADD COLUMN "visitMinutes" INTEGER NOT NULL DEFAULT 0;

CREATE TABLE "CustomerVisit" (
    "id" SERIAL NOT NULL,
    "employeeId" INTEGER NOT NULL,
    "date" DATE NOT NULL,
    "fullDay" BOOLEAN NOT NULL DEFAULT false,
    "fromTime" TEXT,
    "toTime" TEXT,
    "customer" TEXT NOT NULL,
    "place" TEXT,
    "purpose" TEXT NOT NULL,
    "status" "RequestStatus" NOT NULL DEFAULT 'PENDING',
    "approverId" INTEGER,
    "decidedAt" TIMESTAMP(3),
    "enteredById" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CustomerVisit_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "CustomerVisit_employeeId_date_idx" ON "CustomerVisit"("employeeId", "date");
CREATE INDEX "CustomerVisit_date_idx" ON "CustomerVisit"("date");

ALTER TABLE "CustomerVisit" ADD CONSTRAINT "CustomerVisit_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CustomerVisit" ADD CONSTRAINT "CustomerVisit_approverId_fkey" FOREIGN KEY ("approverId") REFERENCES "Employee"("id") ON DELETE SET NULL ON UPDATE CASCADE;
