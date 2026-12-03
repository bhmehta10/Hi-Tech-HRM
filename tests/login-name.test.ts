import { describe, expect, it } from "vitest";
import { assignLoginNames, normaliseLoginName } from "@/lib/domain/login-name";

describe("assignLoginNames", () => {
  it("uses the lowercase first name", () => {
    expect(assignLoginNames([{ id: 1, name: "RAHUL Sharma", loginName: null }]).get(1)).toBe("rahul");
  });
  it("adds the surname initial, then the surname, when first names clash", () => {
    const r = assignLoginNames([
      { id: 1, name: "Rahul Sharma", loginName: null },
      { id: 2, name: "Rahul Shah", loginName: null },
      { id: 3, name: "Rahul Singh", loginName: null },
    ]);
    expect([r.get(1), r.get(2), r.get(3)]).toEqual(["rahul", "rahuls", "rahulsingh"]);
  });
  it("keeps names already given and avoids them", () => {
    const r = assignLoginNames([
      { id: 5, name: "Priya Patel", loginName: null },
      { id: 9, name: "Priya Mehta", loginName: "priya" },
    ]);
    expect(r.get(5)).toBe("priyap");
    expect(r.has(9)).toBe(false);
  });
  it("falls back to a number for single names", () => {
    const r = assignLoginNames([
      { id: 1, name: "Amit", loginName: null },
      { id: 2, name: "Amit", loginName: null },
    ]);
    expect(r.get(2)).toBe("amit2");
  });
  it("normalises typed names", () => {
    expect(normaliseLoginName("  Rahul.S ")).toBe("rahuls");
  });
});
