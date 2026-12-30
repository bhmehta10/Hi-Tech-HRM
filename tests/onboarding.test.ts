import { describe, expect, it } from "vitest";
import { appliesTo, blanksIn, canUpload, dueDate, itemState, policyBlocks, sameName, sniffFile } from "../src/lib/domain/onboarding";
import { DEFAULT_ITEMS, DEFAULT_POLICIES, DEPT_MATCH } from "../src/lib/domain/onboarding-defaults";

const dates = { openOn: "2027-01-04", newFrom: "2027-01-01", existingDue: "2027-02-03" };
const old = { departmentId: 1, joinDate: "2020-05-01" }, fresh = { departmentId: 2, joinDate: "2027-03-10" };

describe("who a line applies to", () => {
  it("everyone, one department, or new joiners only", () => {
    expect(appliesTo({ everyone: true, departmentIds: [] }, old, dates)).toBe(true);
    expect(appliesTo({ everyone: false, departmentIds: [2] }, old, dates)).toBe(false);
    expect(appliesTo({ everyone: false, departmentIds: [2] }, fresh, dates)).toBe(true);
    expect(appliesTo({ everyone: true, departmentIds: [], newOnly: true }, old, dates)).toBe(false);
    expect(appliesTo({ everyone: true, departmentIds: [], newOnly: true }, fresh, dates)).toBe(true);
  });
  it("nobody when no department is chosen, or the person has none", () => {
    expect(appliesTo({ everyone: false, departmentIds: [] }, old, dates)).toBe(false);
    expect(appliesTo({ everyone: false, departmentIds: [1] }, { ...old, departmentId: null }, dates)).toBe(false);
  });
});

describe("due dates", () => {
  it("counts from the joining date for new joiners", () => expect(dueDate(7, "2027-01-02", fresh, dates)).toBe("2027-03-17"));
  it("uses HR's date for existing staff", () => expect(dueDate(3, "2027-01-02", old, dates)).toBe("2027-02-03"));
  it("a line or policy added later is never overdue at once", () => {
    expect(dueDate(7, "2027-06-01", old, dates)).toBe("2027-06-08");
    expect(dueDate(7, "2027-06-01", fresh, dates)).toBe("2027-06-08");
    expect(dueDate(3, "2027-01-10", old, dates)).toBe("2027-02-03");
  });
});

describe("state of a document", () => {
  const st = (status: "PENDING" | "APPROVED" | "REJECTED" | "WAIVED", expiresOn: string | null = null) => itemState({ status, expiresOn }, "2027-03-01");
  it("follows the check and the end date", () => {
    expect(itemState(null, "2027-03-01")).toBe("todo");
    expect(st("APPROVED", "2027-02-28")).toBe("expired");
    expect(st("APPROVED", "2027-03-01")).toBe("expiring");
    expect(st("APPROVED", "2027-03-31")).toBe("expiring");
    expect(st("APPROVED", "2027-04-01")).toBe("done");
  });
  it("a checked document can't be swapped", () => {
    expect([st("APPROVED"), st("WAIVED")].some(canUpload)).toBe(false);
    expect([st("REJECTED"), st("PENDING"), st("APPROVED", "2027-02-01")].every(canUpload)).toBe(true);
  });
});

describe("files, blanks, names and text", () => {
  it("goes by the content, not the name", () => {
    expect(sniffFile(Buffer.from("%PDF-1.7 x"))).toBe("application/pdf");
    expect(sniffFile(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1]))).toBe("image/jpeg");
    expect(sniffFile(Buffer.from("<html><script>"))).toBeNull();
    expect(sniffFile(Buffer.from(""))).toBeNull();
  });
  it("finds blanks", () => expect(blanksIn("Call [[name]] or [[phone\nno]]. [ok]")).toEqual(["name", "phone\nno"]));
  it("compares names loosely, never empty", () => {
    expect(sameName(" ravi  k. Dummy", "Ravi K Dummy")).toBe(true);
    expect(sameName("Ravi", "Ravi Dummy")).toBe(false);
    expect(sameName(" ", " ")).toBe(false);
  });
  it("reads headings, bullets and paragraphs", () => {
    expect(policyBlocks("One\ntwo\r\n\nthree\n## Head\n- a\n- b\nend")).toEqual([
      { kind: "text", text: "One two" }, { kind: "text", text: "three" }, { kind: "heading", text: "Head" },
      { kind: "list", items: ["a", "b"] }, { kind: "text", text: "end" },
    ]);
  });
});

describe("recommended set", () => {
  it("has no repeated titles", () => {
    for (const list of [DEFAULT_ITEMS, DEFAULT_POLICIES]) expect(new Set(list.map((x) => x.title)).size).toBe(list.length);
  });
  it("matches usual department names", () => {
    expect(DEPT_MATCH.accounts.test.test("Accounts & Finance")).toBe(true);
    expect(DEPT_MATCH.warehouse.test.test("Dummy Stores")).toBe(true);
    expect(DEPT_MATCH.hr.test.test("Chrome plating")).toBe(false);
  });
});
