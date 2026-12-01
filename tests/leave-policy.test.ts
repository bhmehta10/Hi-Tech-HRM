import { describe, expect, it } from "vitest";
import {
  addMonths, compOffDays, compOffToExpire, confirmationDate, creditsDue, leaveYearLabel, leaveYearStartMonth,
  meetsNotice, monthlyAllowance, plStartMonth, plYearEnd, workingDaysBetween,
} from "../src/lib/domain/leave-policy";
import { chargeableLeaveDays } from "../src/lib/domain/leave";

const reasons = (cs: { reason: string; days: number }[]) => cs.map((c) => `${c.reason}=${c.days}`);

describe("leave year and dates", () => {
  it("runs April to March", () => {
    expect(leaveYearStartMonth("2027-03-31")).toBe("2026-04");
    expect(leaveYearStartMonth("2027-04-01")).toBe("2027-04");
    expect(leaveYearLabel("2026-12-01")).toBe("FY2026-27");
  });
  it("adds months, clamping to the month end", () => {
    expect(addMonths("2026-08-31", 6)).toBe("2027-02-28");
  });
  it("confirms after 6 months and starts PL the next month", () => {
    const e = { joinDate: "2026-12-10", probationMonths: 6 };
    expect(confirmationDate(e)).toBe("2027-06-10");
    expect(plStartMonth(e)).toBe("2027-07");
    expect(plStartMonth({ joinDate: "2026-12-01", probationMonths: 6 })).toBe("2027-06");
  });
});

describe("credits", () => {
  it("gives a probationer 1 day per completed month and nothing else", () => {
    const e = { joinDate: "2026-12-10", probationMonths: 6 };
    expect(reasons(creditsDue(e, "2027-03-15"))).toEqual([
      "Probation leave, month 1=1", "Probation leave, month 2=1", "Probation leave, month 3=1",
    ]);
  });

  it("gives confirmed staff 1 PL this month and pro-rata SL/CL from the policy start", () => {
    const e = { joinDate: "2020-01-01", probationMonths: 6 };
    // Policy starts Dec 2026: Dec-Mar is 4 months of 8 days = 2.67, rounded to 2.5.
    expect(reasons(creditsDue(e, "2026-12-01"))).toEqual(["PL credit 2026-12=1", "SL/CL credit FY2026-27=2.5"]);
    expect(reasons(creditsDue(e, "2027-04-01"))).toEqual(["PL credit 2027-04=1", "SL/CL credit FY2027-28=8"]);
  });

  it("pro-rates SL/CL in the year of confirmation", () => {
    const e = { joinDate: "2026-12-10", probationMonths: 6 }; // PL from July 2027: 9 months
    expect(reasons(creditsDue(e, "2027-07-01"))).toContain("SL/CL credit FY2027-28=6");
    expect(reasons(creditsDue(e, "2027-06-20")).some((r) => r.startsWith("PL"))).toBe(false);
  });
});

describe("year end and comp-off", () => {
  it("encashes up to 12 PL and lapses the rest", () => {
    expect(plYearEnd(9)).toEqual({ encash: 9, lapse: 0 });
    expect(plYearEnd(15.5)).toEqual({ encash: 12, lapse: 3.5 });
    expect(plYearEnd(-1)).toEqual({ encash: 0, lapse: 0 });
  });
  it("earns half or full comp-off by hours worked", () => {
    expect(compOffDays(200)).toBe(0);
    expect(compOffDays(300)).toBe(0.5);
    expect(compOffDays(400)).toBe(1);
  });
  it("expires only the balance not covered by credits still in date", () => {
    expect(compOffToExpire(1.5, 1)).toBe(0.5);
    expect(compOffToExpire(1, 1.5)).toBe(0);
  });
});

describe("monthly limit and notice", () => {
  it("allows 2 days a month plus unused days from earlier months of the leave year", () => {
    expect(monthlyAllowance("2026-12", "2020-01-01", 0)).toBe(2);
    expect(monthlyAllowance("2027-02", "2020-01-01", 1)).toBe(5);
    expect(monthlyAllowance("2027-04", "2020-01-01", 0)).toBe(2); // new leave year resets
    expect(monthlyAllowance("2027-01", "2027-01-05", 0)).toBe(2); // counted from joining month
  });
  it("needs 3 working days of notice for 1-2 days, 7 days for 3-5 and 15 for more", () => {
    // Thu 3 Dec 2026 -> Mon 7 Dec: Fri, Sat, Mon = 3 working days.
    expect(workingDaysBetween("2026-12-03", "2026-12-07")).toBe(3);
    expect(meetsNotice(1, "2026-12-03", "2026-12-07")).toBe(true);
    expect(meetsNotice(1, "2026-12-04", "2026-12-07")).toBe(false);
    expect(meetsNotice(4, "2026-12-03", "2026-12-10")).toBe(true);
    expect(meetsNotice(6, "2026-12-03", "2026-12-10")).toBe(false);
  });
  it("never charges Sundays or holidays (no sandwich rule)", () => {
    // Sat 5 Dec to Mon 7 Dec 2026: Sunday is free.
    expect(chargeableLeaveDays("2026-12-05", "2026-12-07", [0], new Set())).toBe(2);
  });
});
