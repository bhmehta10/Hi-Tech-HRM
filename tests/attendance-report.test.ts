import { describe, expect, it } from "vitest";
import { correctionDeadline, dayIssue, monthBeingChecked, withinCorrectionTime } from "../src/lib/domain/attendance-report";

const day = (o: object) => ({ status: "PRESENT" as const, leaveCode: null, lateMinutes: 0, permissionUsed: false, ...o });

describe("monthly attendance report", () => {
  it("last month is open from the 1st to the 3rd, across a new year", () => {
    expect(monthBeingChecked("2027-01-01")).toBe("2026-12");
    expect(monthBeingChecked("2027-01-03")).toBe("2026-12");
    expect(monthBeingChecked("2027-01-04")).toBeNull();
    expect(correctionDeadline("2026-12")).toBe("2027-01-03");
  });

  it("any day of last month can be corrected until the 3rd, then only the last 3 working days", () => {
    expect(withinCorrectionTime("2026-12-01", "2027-01-03")).toBe(true);
    expect(withinCorrectionTime("2026-11-30", "2027-01-03")).toBe(false);
    expect(withinCorrectionTime("2026-12-01", "2027-01-04")).toBe(false);
    expect(withinCorrectionTime("2026-12-31", "2027-01-04")).toBe(true);
    expect(withinCorrectionTime("2026-12-10", "2026-12-15")).toBe(false);
  });

  it("points out missed punches, absences, half days and late marks only", () => {
    expect(dayIssue(day({}))).toBeNull();
    expect(dayIssue(day({ status: "WEEKLY_OFF" }))).toBeNull();
    expect(dayIssue(day({ status: "LEAVE", leaveCode: "PL" }))).toBeNull();
    expect(dayIssue(day({ status: "HALF_DAY", leaveCode: "PL" }))).toBeNull();
    expect(dayIssue(day({ status: "MISSED_PUNCH" }))).toContain("Missed punch");
    expect(dayIssue(day({ status: "ABSENT" }))).toContain("Absent");
    expect(dayIssue(day({ status: "HALF_DAY", lateMinutes: 130 }))).toBe("Half day, 130 min late");
    expect(dayIssue(day({ lateMinutes: 20, permissionUsed: true }))).toBe("20 min late, permission used");
  });
});
