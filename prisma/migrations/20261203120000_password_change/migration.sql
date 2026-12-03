-- Employees choose their own password the first time they sign in.
ALTER TABLE "Employee" ADD COLUMN "mustChangePassword" BOOLEAN NOT NULL DEFAULT true;
-- HR admins already set their own password, so they are not asked again.
UPDATE "Employee" SET "mustChangePassword" = false WHERE "role" = 'ADMIN';

-- Staff sign in with a login name (their first name); filled in by the app for everyone without one.
ALTER TABLE "Employee" ADD COLUMN "loginName" TEXT;
CREATE UNIQUE INDEX "Employee_loginName_key" ON "Employee"("loginName");
