import { describe, expect, it } from "vitest";
import { evaluateDay, type ShiftRules } from "../src/lib/domain/attendance";
import { istDateTime } from "../src/lib/domain/time";

// Hi-Tech flexi: first punch 8:30-10:30, 8 h 30 min from first punch, 2 permissions of 2 h, 3 graces of 10 min.
const flexi: ShiftRules = {
  startTime: "08:30", endTime: "19:00", latestStart: "10:30", graceMinutes: 10,
  fullDayMinutes: 510, halfDayMinutes: 255, otThresholdMinutes: 0, weeklyOffs: [0],
  permissionMinutes: 120, permissionsPerMonth: 2, graceUsesPerMonth: 3,
};
const accounts: ShiftRules = { ...flexi, latestStart: "11:45", endTime: "20:15" };
const D = "2026-12-03"; // Thursday
const at = (t: string) => istDateTime(D, t);
const day = (inT: string, outT: string, extra: object = {}, shift = flexi) =>
  evaluateDay({ date: D, shift, isHoliday: false, punches: [at(inT), at(outT)], ...extra });

describe("flexi timing", () => {
  it("is present when 8 h 30 min is worked from a punch inside the window", () => {
    const r = day("09:47", "18:17");
    expect(r.status).toBe("PRESENT");
    expect(r.permissionUsed).toBe(false);
    expect(r.lateMinutes).toBe(0);
    expect(r.otMinutes).toBe(0);
  });

  it("counts a punch before 8:30 from 8:30", () => {
    expect(day("08:00", "17:00").status).toBe("PRESENT");
    const early = day("08:00", "16:45", { graceUsed: 3, permissionsUsed: 2 });
    expect(early.workedMinutes).toBe(495);
    expect(early.status).toBe("HALF_DAY");
  });

  it("forgives a shortfall of up to 10 minutes three times a month", () => {
    const r = day("09:00", "17:22");
    expect(r.status).toBe("PRESENT");
    expect(r.graceUsed).toBe(true);
    expect(day("09:00", "17:22", { graceUsed: 3 }).permissionUsed).toBe(true);
  });

  it("uses a permission for leaving up to 2 hours early", () => {
    const r = day("09:00", "15:30");
    expect(r.status).toBe("PRESENT");
    expect(r.permissionUsed).toBe(true);
  });

  it("uses a permission for arriving up to 2 hours late", () => {
    const r = day("12:15", "20:45");
    expect(r.status).toBe("PRESENT");
    expect(r.permissionUsed).toBe(true);
    expect(r.lateMinutes).toBe(105);
  });

  it("is a half day when late and no permission is left", () => {
    expect(day("11:00", "19:30", { permissionsUsed: 2 }).status).toBe("HALF_DAY");
  });

  it("is a half day when more than 2 hours late, even with permissions left", () => {
    const r = day("12:45", "21:15");
    expect(r.status).toBe("HALF_DAY");
    expect(r.permissionUsed).toBe(false);
  });

  it("is absent under 4 h 15 min", () => {
    expect(day("09:00", "13:00").status).toBe("ABSENT");
  });

  it("gives the accounts team a window up to 11:45", () => {
    expect(day("11:40", "20:10", {}, accounts).status).toBe("PRESENT");
    expect(day("11:40", "20:10", {}, accounts).permissionUsed).toBe(false);
  });

  it("pays a half-day leave when the other half is worked", () => {
    const r = day("13:30", "18:00", { halfDayLeaveCode: "PL" });
    expect(r.status).toBe("HALF_DAY");
    expect(r.leaveCode).toBe("PL");
  });
});

describe("Warehouse: in by 11:30, full day from 6 PM, half-day overtime after 6:45 PM", () => {
  const wh: ShiftRules = {
    startTime: "08:30", endTime: "18:00", graceMinutes: 10, fullDayMinutes: 510, halfDayMinutes: 255,
    otThresholdMinutes: 0, weeklyOffs: [0], latestStart: "11:30", permissionMinutes: 120,
    permissionsPerMonth: 2, graceUsesPerMonth: 3, fixedEnd: true, otHalfDayAfter: "18:45",
  };
  const day = (inT: string, outT: string, extra: object = {}) =>
    evaluateDay({ date: "2026-12-09", shift: wh, isHoliday: false, punches: [istDateTime("2026-12-09", inT), istDateTime("2026-12-09", outT)], ...extra });

  it("is a full day when in at 11:20 and out at 6:05, without using a permission", () => {
    expect(day("11:20", "18:05")).toMatchObject({ status: "PRESENT", permissionUsed: false, graceUsed: false, otHalfDay: false });
  });
  it("is a full day when in at 9:00 and out at 6:00", () => {
    expect(day("09:00", "18:00")).toMatchObject({ status: "PRESENT", permissionUsed: false });
  });
  it("forgives leaving up to 10 minutes before 6 with grace", () => {
    expect(day("10:00", "17:52")).toMatchObject({ status: "PRESENT", graceUsed: true });
  });
  it("uses a permission for leaving at 5 PM", () => {
    expect(day("10:00", "17:00")).toMatchObject({ status: "PRESENT", permissionUsed: true });
  });
  it("is a half day for leaving at 5 PM with no permissions left", () => {
    expect(day("10:00", "17:00", { permissionsUsed: 2 })).toMatchObject({ status: "HALF_DAY", otHalfDay: false });
  });
  it("uses a permission for coming in at 12:15", () => {
    expect(day("12:15", "18:10")).toMatchObject({ status: "PRESENT", permissionUsed: true });
  });
  it("is a half day for coming in after 1:30", () => {
    expect(day("13:45", "18:10")).toMatchObject({ status: "HALF_DAY" });
  });
  it("earns half-day overtime for staying past 6:45 PM", () => {
    expect(day("10:00", "18:45")).toMatchObject({ status: "PRESENT", otHalfDay: false });
    expect(day("10:00", "18:50")).toMatchObject({ status: "PRESENT", otHalfDay: true });
  });
  it("gives no overtime on a half day", () => {
    expect(day("13:45", "20:00")).toMatchObject({ status: "HALF_DAY", otHalfDay: false });
  });
  it("gives no overtime on shifts without an overtime time", () => {
    expect(evaluateDay({ date: D, shift: flexi, isHoliday: false, punches: [at("09:00"), at("21:00")] })).toMatchObject({ otHalfDay: false });
  });
});
