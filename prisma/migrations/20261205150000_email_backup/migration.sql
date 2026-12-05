-- Outgoing email settings, alert switch and nightly backup bookkeeping
ALTER TABLE "CompanyProfile"
  ADD COLUMN "mailMethod" TEXT NOT NULL DEFAULT 'M365',
  ADD COLUMN "msTenantId" TEXT,
  ADD COLUMN "msClientId" TEXT,
  ADD COLUMN "msClientSecret" TEXT,
  ADD COLUMN "smtpHost" TEXT,
  ADD COLUMN "smtpPort" INTEGER,
  ADD COLUMN "smtpUser" TEXT,
  ADD COLUMN "smtpPass" TEXT,
  ADD COLUMN "mailFrom" TEXT,
  ADD COLUMN "alertsOn" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "backupEmail" TEXT,
  ADD COLUMN "lastDigestOn" TEXT,
  ADD COLUMN "lastBackupOn" TEXT,
  ADD COLUMN "lastBackupNote" TEXT;
