-- Wrong sign-in tries in a row, and until when the login is locked
ALTER TABLE "Employee" ADD COLUMN "failedLogins" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "lockedUntil" TIMESTAMP(3);
