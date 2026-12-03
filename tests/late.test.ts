import { describe, expect, it } from "vitest";
import { minutesLate } from "../src/lib/domain/late";
import { istDateTime } from "../src/lib/domain/time";

const flexi = { startTime: "08:30", latestStart: "10:30", graceMinutes: 10 };
const fixed = { startTime: "09:30", latestStart: null, graceMinutes: 10 };

describe("minutesLate", () => {
  it("is 0 when not in yet", () => expect(minutesLate("2026-12-03", null, flexi)).toBe(0));
  it("flexi: on time up to the latest start", () => expect(minutesLate("2026-12-03", istDateTime("2026-12-03", "10:30"), flexi)).toBe(0));
  it("flexi: counts from the latest start", () => expect(minutesLate("2026-12-03", istDateTime("2026-12-03", "10:52"), flexi)).toBe(22));
  it("fixed shift: grace allowed", () => expect(minutesLate("2026-12-03", istDateTime("2026-12-03", "09:39"), fixed)).toBe(0));
  it("fixed shift: late after grace", () => expect(minutesLate("2026-12-03", istDateTime("2026-12-03", "09:55"), fixed)).toBe(15));
});
