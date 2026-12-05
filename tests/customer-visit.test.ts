import { describe, expect, it } from "vitest";
import { evaluateDay, type ShiftRules } from "../src/lib/domain/attendance";
import { istDateTime } from "../src/lib/domain/time";

const flexi: ShiftRules = {
  startTime: "08:30", endTime: "19:00", latestStart: "10:30", graceMinutes: 10,
  fullDayMinutes: 510, halfDayMinutes: 255, otThresholdMinutes: 0, weeklyOffs: [0],
  permissionMinutes: 120, permissionsPerMonth: 2, graceUsesPerMonth: 3,
};
const general: ShiftRules = {
  startTime: "09:30", endTime: "18:30", graceMinutes: 10, fullDayMinutes: 480, halfDayMinutes: 240,
  otThresholdMinutes: 30, weeklyOffs: [0],
};
const D = "2026-12-03"; // Thursday
const at = (t: string) => istDateTime(D, t);
const run = (punches: string[], visits: object[], shift = flexi, extra: object = {}) =>
  evaluateDay({ date: D, shift, isHoliday: false, punches: punches.map(at), visits: visits as never, ...extra });

describe("customer visits", () => {
  it("a full-day visit with no punch is present, not absent", () => {
    const r = run([], [{ fullDay: true }]);
    expect(r.status).toBe("PRESENT");
    expect(r.lateMinutes).toBe(0);
    expect(r.permissionUsed).toBe(false);
    expect(r.visitMinutes).toBe(510);
    const g = run([], [{ fullDay: true }], general);
    expect(g.status).toBe("PRESENT");
    expect(g.otMinutes).toBe(0);
  });

  it("a full-day visit uses no permission even when every permission is gone", () => {
    expect(run([], [{ fullDay: true }], flexi, { permissionsUsed: 2, graceUsed: 3 }).status).toBe("PRESENT");
  });

  it("morning visit, then office: the day starts at the visit, so it is not late", () => {
    const r = run(["13:00", "17:45"], [{ from: "09:15", to: "12:30" }]);
    expect(r.status).toBe("PRESENT");
    expect(r.lateMinutes).toBe(0);
    expect(r.permissionUsed).toBe(false);
  });

  it("office in the morning, then a visit with no punch out: not a missed punch", () => {
    const r = run(["09:30"], [{ from: "14:00", to: "18:00" }]);
    expect(r.status).toBe("PRESENT");
    expect(r.firstIn).toEqual(at("09:30"));
    expect(r.lastOut).toEqual(at("18:00"));
  });

  it("a short visit alone is only as good as the hours it covers", () => {
    expect(run([], [{ from: "10:00", to: "15:00" }]).status).toBe("HALF_DAY");
    expect(run([], [{ from: "10:00", to: "12:00" }]).status).toBe("ABSENT");
  });

  it("two visits in a day join up", () => {
    const r = run([], [{ from: "09:30", to: "12:00" }, { from: "14:00", to: "18:00" }]);
    expect(r.status).toBe("PRESENT");
    expect(r.visitMinutes).toBe(150 + 240);
  });

  it("a Sunday visit stays a weekly off but records the hours for comp-off", () => {
    const sunday = "2026-12-06";
    const r = evaluateDay({ date: sunday, shift: flexi, isHoliday: false, punches: [], visits: [{ from: "10:00", to: "17:00" }] });
    expect(r.status).toBe("WEEKLY_OFF");
    expect(r.workedMinutes).toBe(420);
  });

  it("days without visits are unchanged", () => {
    const r = run(["09:47", "18:17"], []);
    expect(r.status).toBe("PRESENT");
    expect(r.visitMinutes).toBe(0);
  });
});

import { checkVisit } from "../src/lib/domain/customer-visit";

describe("recording a customer visit", () => {
  const base = { date: "2026-12-03", fullDay: true, customer: "Asian Paints, Bhandup", purpose: "Order follow-up" };
  const today = "2026-12-04"; // Friday
  it("accepts a whole-day visit for yesterday", () => {
    expect(checkVisit(base, today, { byAdmin: false })).toBeNull();
  });
  it("needs a customer and a purpose", () => {
    expect(checkVisit({ ...base, customer: " " }, today, { byAdmin: false })).toBe("invalid");
    expect(checkVisit({ ...base, purpose: "" }, today, { byAdmin: false })).toBe("invalid");
  });
  it("needs from before to for part of a day", () => {
    expect(checkVisit({ ...base, fullDay: false, from: "14:00", to: "13:00" }, today, { byAdmin: false })).toBe("times");
    expect(checkVisit({ ...base, fullDay: false, from: "14:00" }, today, { byAdmin: false })).toBe("times");
    expect(checkVisit({ ...base, fullDay: false, from: "14:00", to: "18:00" }, today, { byAdmin: false })).toBeNull();
  });
  it("employees have 3 working days to record a past visit; HR can enter any date", () => {
    expect(checkVisit({ ...base, date: "2026-11-25" }, today, { byAdmin: false })).toBe("late");
    expect(checkVisit({ ...base, date: "2026-11-25" }, today, { byAdmin: true })).toBeNull();
  });
  it("can be planned ahead, up to 60 days", () => {
    expect(checkVisit({ ...base, date: "2026-12-20" }, today, { byAdmin: false })).toBeNull();
    expect(checkVisit({ ...base, date: "2027-03-01" }, today, { byAdmin: false })).toBe("ahead");
  });
});
