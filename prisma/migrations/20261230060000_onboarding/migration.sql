-- CreateEnum
CREATE TYPE "ChecklistKind" AS ENUM ('UPLOAD', 'ISSUE', 'TASK');

-- CreateEnum
CREATE TYPE "ItemStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'WAIVED');

-- DropForeignKey
ALTER TABLE "EmployeeDocument" DROP CONSTRAINT "EmployeeDocument_employeeId_fkey";

-- AlterTable
ALTER TABLE "Employee" ADD COLUMN     "noChecklist" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "CompanyProfile" ADD COLUMN     "lastOnboardingOn" TEXT,
ADD COLUMN     "onboardingExistingDue" DATE,
ADD COLUMN     "onboardingNewFrom" DATE,
ADD COLUMN     "onboardingOpenOn" DATE;

-- DropTable (never used: no screen ever wrote to it)
DROP TABLE "EmployeeDocument";

-- CreateTable
CREATE TABLE "ChecklistItem" (
    "id" SERIAL NOT NULL,
    "kind" "ChecklistKind" NOT NULL,
    "title" TEXT NOT NULL,
    "help" TEXT NOT NULL DEFAULT '',
    "everyone" BOOLEAN NOT NULL DEFAULT true,
    "newOnly" BOOLEAN NOT NULL DEFAULT false,
    "required" BOOLEAN NOT NULL DEFAULT true,
    "dueDays" INTEGER NOT NULL DEFAULT 7,
    "hasExpiry" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sort" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChecklistItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EmployeeItem" (
    "id" SERIAL NOT NULL,
    "employeeId" INTEGER NOT NULL,
    "itemId" INTEGER NOT NULL,
    "status" "ItemStatus" NOT NULL DEFAULT 'PENDING',
    "note" TEXT,
    "expiresOn" DATE,
    "uploadedById" INTEGER,
    "uploadedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedById" INTEGER,
    "decidedAt" TIMESTAMP(3),

    CONSTRAINT "EmployeeItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StoredFile" (
    "id" SERIAL NOT NULL,
    "employeeItemId" INTEGER,
    "policyVersionId" INTEGER,
    "name" TEXT NOT NULL,
    "mime" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "data" BYTEA NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StoredFile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Policy" (
    "id" SERIAL NOT NULL,
    "title" TEXT NOT NULL,
    "everyone" BOOLEAN NOT NULL DEFAULT true,
    "dueDays" INTEGER NOT NULL DEFAULT 7,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sort" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "Policy_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PolicyVersion" (
    "id" SERIAL NOT NULL,
    "policyId" INTEGER NOT NULL,
    "number" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "changeNote" TEXT,
    "hash" TEXT,
    "publishedAt" TIMESTAMP(3),
    "publishedById" INTEGER,

    CONSTRAINT "PolicyVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PolicySignoff" (
    "id" SERIAL NOT NULL,
    "employeeId" INTEGER NOT NULL,
    "versionId" INTEGER NOT NULL,
    "signedName" TEXT NOT NULL,
    "signedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "hash" TEXT NOT NULL,
    "ip" TEXT,
    "userAgent" TEXT,

    CONSTRAINT "PolicySignoff_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "_DepartmentToPolicy" (
    "A" INTEGER NOT NULL,
    "B" INTEGER NOT NULL,

    CONSTRAINT "_DepartmentToPolicy_AB_pkey" PRIMARY KEY ("A","B")
);

-- CreateTable
CREATE TABLE "_ChecklistItemToDepartment" (
    "A" INTEGER NOT NULL,
    "B" INTEGER NOT NULL,

    CONSTRAINT "_ChecklistItemToDepartment_AB_pkey" PRIMARY KEY ("A","B")
);

-- CreateIndex
CREATE UNIQUE INDEX "ChecklistItem_title_key" ON "ChecklistItem"("title");

-- CreateIndex
CREATE INDEX "EmployeeItem_status_idx" ON "EmployeeItem"("status");

-- CreateIndex
CREATE UNIQUE INDEX "EmployeeItem_employeeId_itemId_key" ON "EmployeeItem"("employeeId", "itemId");

-- CreateIndex
CREATE UNIQUE INDEX "StoredFile_policyVersionId_key" ON "StoredFile"("policyVersionId");

-- CreateIndex
CREATE INDEX "StoredFile_employeeItemId_idx" ON "StoredFile"("employeeItemId");

-- CreateIndex
CREATE UNIQUE INDEX "Policy_title_key" ON "Policy"("title");

-- CreateIndex
CREATE UNIQUE INDEX "PolicyVersion_policyId_number_key" ON "PolicyVersion"("policyId", "number");

-- CreateIndex
CREATE UNIQUE INDEX "PolicySignoff_employeeId_versionId_key" ON "PolicySignoff"("employeeId", "versionId");

-- CreateIndex
CREATE INDEX "_DepartmentToPolicy_B_index" ON "_DepartmentToPolicy"("B");

-- CreateIndex
CREATE INDEX "_ChecklistItemToDepartment_B_index" ON "_ChecklistItemToDepartment"("B");

-- AddForeignKey
ALTER TABLE "EmployeeItem" ADD CONSTRAINT "EmployeeItem_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmployeeItem" ADD CONSTRAINT "EmployeeItem_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "ChecklistItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoredFile" ADD CONSTRAINT "StoredFile_employeeItemId_fkey" FOREIGN KEY ("employeeItemId") REFERENCES "EmployeeItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoredFile" ADD CONSTRAINT "StoredFile_policyVersionId_fkey" FOREIGN KEY ("policyVersionId") REFERENCES "PolicyVersion"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PolicyVersion" ADD CONSTRAINT "PolicyVersion_policyId_fkey" FOREIGN KEY ("policyId") REFERENCES "Policy"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PolicySignoff" ADD CONSTRAINT "PolicySignoff_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PolicySignoff" ADD CONSTRAINT "PolicySignoff_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "PolicyVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_DepartmentToPolicy" ADD CONSTRAINT "_DepartmentToPolicy_A_fkey" FOREIGN KEY ("A") REFERENCES "Department"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_DepartmentToPolicy" ADD CONSTRAINT "_DepartmentToPolicy_B_fkey" FOREIGN KEY ("B") REFERENCES "Policy"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_ChecklistItemToDepartment" ADD CONSTRAINT "_ChecklistItemToDepartment_A_fkey" FOREIGN KEY ("A") REFERENCES "ChecklistItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_ChecklistItemToDepartment" ADD CONSTRAINT "_ChecklistItemToDepartment_B_fkey" FOREIGN KEY ("B") REFERENCES "Department"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- The shared HR admin login is not a person, so it gets no checklist (HR can change this per person).
UPDATE "Employee" SET "noChecklist" = true WHERE "role" = 'ADMIN' AND "deviceUserId" IS NULL;
