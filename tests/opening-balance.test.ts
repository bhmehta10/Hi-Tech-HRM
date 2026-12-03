import { describe, expect, it } from "vitest";
import { openingBalanceReason, parseOpeningBalances } from "../src/lib/domain/opening-balance";

describe("parseOpeningBalances", () => {
  it("reads PL and SL/CL by heading and skips blanks", () => {
    const { rows, rejected } = parseOpeningBalances("code,name,PL,SL/CL\n1,Asha,7.5,3\n2,Ravi,,2\n3,Neha,,\n");
    expect(rejected).toEqual([]);
    expect(rows).toEqual([
      { code: "1", balances: { PL: 7.5, SLCL: 3 } },
      { code: "2", balances: { SLCL: 2 } },
    ]);
  });
  it("rejects bad numbers and duplicate codes", () => {
    const { rows, rejected } = parseOpeningBalances("Employee Code\tPaid leave\n1\tabc\n2\t1.3\n4\t2\n4\t3\n5\t-1");
    expect(rows).toEqual([{ code: "4", balances: { PL: 2 } }]);
    expect(rejected).toHaveLength(4);
  });
  it("needs a code column and at least one leave column", () => {
    expect(parseOpeningBalances("name,PL\nAsha,3").rows).toEqual([]);
  });
  it("labels the day before the policy started", () => {
    expect(openingBalanceReason()).toBe("Opening balance as on 30 Nov 2026");
  });
});
