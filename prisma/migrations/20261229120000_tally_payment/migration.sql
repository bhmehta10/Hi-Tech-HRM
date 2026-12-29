-- Salary payment file for Tally: ledger names, and when each month's file was last downloaded.
ALTER TABLE "Employee" ADD COLUMN "tallyLedger" TEXT;

ALTER TABLE "CompanyProfile" ADD COLUMN "tallyBankLedger" TEXT,
ADD COLUMN "tallySalaryLedger" TEXT,
ADD COLUMN "tallyVoucherType" TEXT NOT NULL DEFAULT 'Payment',
ADD COLUMN "tallyTransferMode" TEXT;

ALTER TABLE "PayrollRun" ADD COLUMN "paymentFileAt" TIMESTAMP(3),
ADD COLUMN "paymentFileBy" INTEGER;
