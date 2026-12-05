-- Phone punches from a work site (warehouse staff who cannot reach the fingerprint machine)
ALTER TABLE "Employee" ADD COLUMN "locationPunch" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "RawPunch" ADD COLUMN "employeeId" INTEGER,
ADD COLUMN "latitude" DOUBLE PRECISION,
ADD COLUMN "longitude" DOUBLE PRECISION,
ADD COLUMN "accuracyM" INTEGER,
ADD COLUMN "distanceM" INTEGER,
ADD COLUMN "siteName" TEXT;

CREATE INDEX "RawPunch_employeeId_punchTime_idx" ON "RawPunch"("employeeId", "punchTime");

CREATE TABLE "WorkSite" (
    "id" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "latitude" DOUBLE PRECISION NOT NULL,
    "longitude" DOUBLE PRECISION NOT NULL,
    "radiusM" INTEGER NOT NULL DEFAULT 150,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "WorkSite_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "WorkSite_name_key" ON "WorkSite"("name");
