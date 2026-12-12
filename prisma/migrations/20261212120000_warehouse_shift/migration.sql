-- Flexi with a fixed out time: a full day is in by the latest start and out at or after the end time.
ALTER TABLE "Shift" ADD COLUMN "fixedEnd" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "otHalfDayAfter" TEXT;

-- Warehouse overtime: a full day with a last punch after the shift's overtime time.
ALTER TABLE "AttendanceDay" ADD COLUMN "otHalfDay" BOOLEAN NOT NULL DEFAULT false;

-- Warehouse (Bhavik, 12 Dec 2026): in by 11:30 AM; out at 6:00 PM or later is a full day;
-- out after 6:45 PM adds half a day's pay as overtime. Sunday off. Late coming or leaving
-- before 6 PM uses the same 2 permissions (up to 2 h) and 3 x 10-min grace a month.
INSERT INTO "Shift" ("name", "startTime", "endTime", "graceMinutes", "fullDayMinutes", "halfDayMinutes",
  "otThresholdMinutes", "weeklyOffs", "latestStart", "permissionMinutes", "permissionsPerMonth", "graceUsesPerMonth",
  "fixedEnd", "otHalfDayAfter") VALUES
  ('Warehouse', '08:30', '18:00', 10, 510, 255, 0, ARRAY[0], '11:30', 120, 2, 3, true, '18:45')
ON CONFLICT ("name") DO NOTHING;

-- The warehouse staff are the people allowed to punch from their phone at a work site.
-- The app re-reads the current month's attendance when it restarts after this update.
UPDATE "Employee" SET "shiftId" = (SELECT "id" FROM "Shift" WHERE "name" = 'Warehouse')
WHERE "locationPunch" = true AND "active" = true;
