import { describe, expect, it } from "vitest";
import { changedFields, planJoinDateChange, previousMonthStart } from "@/lib/domain/employee-edit";

describe("previousMonthStart", () => {
  it("goes back one month, across the year end", () => {
    expect(previousMonthStart("2026-12-04")).toBe("2026-11-01");
    expect(previousMonthStart("2027-01-31")).toBe("2026-12-01");
  });
});

describe("planJoinDateChange", () => {
  it("does nothing when the date is unchanged", () => {
    expect(planJoinDateChange("2026-11-10", "2026-11-10", "2026-12-04")).toEqual({ clearBefore: null, reprocess: null, direction: null });
  });
  it("clears days before a later joining date", () => {
    expect(planJoinDateChange("2026-11-10", "2026-11-20", "2026-12-04")).toEqual({ clearBefore: "2026-11-20", reprocess: null, direction: "later" });
  });
  it("works out the days between a new earlier date and the old one", () => {
    expect(planJoinDateChange("2026-11-20", "2026-11-10", "2026-12-04").reprocess).toEqual({ from: "2026-11-10", to: "2026-11-19" });
  });
  it("only re-runs last month and this month for a date far in the past", () => {
    expect(planJoinDateChange("2026-12-01", "2019-06-15", "2026-12-04").reprocess).toEqual({ from: "2026-11-01", to: "2026-11-30" });
  });
  it("re-runs nothing when both dates are long ago (a spelling-style correction of an old date)", () => {
    expect(planJoinDateChange("2019-06-15", "2019-05-15", "2026-12-04")).toEqual({ clearBefore: null, reprocess: null, direction: "earlier" });
  });
  it("stops at today when the old date was in the future", () => {
    expect(planJoinDateChange("2026-12-20", "2026-12-01", "2026-12-04").reprocess).toEqual({ from: "2026-12-01", to: "2026-12-04" });
  });
});

describe("changedFields", () => {
  it("lists only real changes, treating empty and missing alike", () => {
    expect(changedFields({ name: "Pooja Rajgur", phone: null, email: "a@b.in" }, { name: "Pooja Rajguru", phone: undefined, email: "a@b.in" })).toEqual(["name"]);
  });
});
