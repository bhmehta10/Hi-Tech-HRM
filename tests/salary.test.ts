import { describe, expect, it } from "vitest";
import {
  calculateSalary, maharashtraPt, parseAdjustments, parseSalaryStructures, rupeesInWords, salaryRegisterCsv, type CalcInput,
} from "../src/lib/domain/salary";

const days = (paid: number, inMonth = 31, plEncashed = 0): CalcInput["days"] =>
  ({ inMonth, paid, lop: inMonth - paid, present: paid - 5, paidLeave: 0, weeklyOffsHolidays: 5, plEncashed });

const base = (over: Partial<CalcInput> = {}): CalcInput => ({
  month: "2026-12",
  employee: { code: "1", name: "Asha" },
  structure: {
    earnings: [{ name: "Basic", amount: 15000 }, { name: "HRA", amount: 6000 }, { name: "Special Allowance", amount: 4000 }],
    pf: "CAPPED", esi: false, pt: true, tds: 0, gender: "M",
  },
  days: days(31),
  adjustments: [],
  ...over,
});

describe("parseSalaryStructures", () => {
  it("reads known columns and treats other number columns as earnings", () => {
    const { rows, rejected, earningHeads } = parseSalaryStructures(
      "code,name,effective from,designation,gender,Basic,HRA,Conveyance,Gross,annual CTC,PF,ESI,PT,TDS,PAN,Location\n" +
      "1,Asha,2026-12,Chemist,F,\"15,000\",6000,1600,22600,300000,Y,N,Y,500,abcde1234f,Pune\n" +
      "2,Ravi,Apr-26,,M,9000,,,,,Full,Y,,,,Pune\n",
      "2026-12",
    );
    expect(rejected).toEqual([]);
    expect(earningHeads).toEqual(["Basic", "HRA", "Conveyance"]);
    expect(rows[0]).toMatchObject({
      code: "1", effectiveFrom: "2026-12-01", gender: "F", designation: "Chemist", pf: "CAPPED", esi: false, pt: true,
      tds: 500, annualCtc: 300000, pan: "ABCDE1234F",
      earnings: [{ name: "Basic", amount: 15000 }, { name: "HRA", amount: 6000 }, { name: "Conveyance", amount: 1600 }],
    });
    expect(rows[1]).toMatchObject({ code: "2", effectiveFrom: "2026-04-01", pf: "FULL", esi: true, pt: true, earnings: [{ name: "Basic", amount: 9000 }] });
  });
  it("uses the given month when effective from is blank and rejects bad rows", () => {
    const { rows, rejected } = parseSalaryStructures("code\tBasic\tPF\n1\t10000\t\n2\t\t\n3\t5000\tmaybe\n1\t3\tN", "2027-01");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ effectiveFrom: "2027-01-01", pf: "NO", pt: true });
    expect(rejected).toHaveLength(3);
  });
  it("needs a code and a pay column", () => {
    expect(parseSalaryStructures("name,PF\nAsha,Y", "2026-12").rows).toEqual([]);
  });
});

describe("parseAdjustments", () => {
  it("splits earnings and deductions by heading", () => {
    const { rows, codes } = parseAdjustments("code,name,Bonus,Advance recovery,TDS\n1,Asha,5000,2000,\n2,Ravi,,,300\n3,Neha,,,\n");
    expect(codes).toEqual(["1", "2", "3"]);
    expect(rows).toEqual([
      { code: "1", name: "Bonus", amount: 5000, deduction: false },
      { code: "1", name: "Advance recovery", amount: 2000, deduction: true },
      { code: "2", name: "TDS", amount: 300, deduction: true },
    ]);
  });
});

describe("maharashtraPt", () => {
  it("follows the slabs", () => {
    expect(maharashtraPt(7500, "M", "2026-12")).toBe(0);
    expect(maharashtraPt(9000, "M", "2026-12")).toBe(175);
    expect(maharashtraPt(12000, "M", "2026-12")).toBe(200);
    expect(maharashtraPt(12000, "M", "2027-02")).toBe(300);
    expect(maharashtraPt(25000, "F", "2026-12")).toBe(0);
    expect(maharashtraPt(25001, "F", "2027-02")).toBe(300);
  });
});

describe("calculateSalary", () => {
  it("pays the full month with PF and PT", () => {
    const s = calculateSalary(base());
    expect(s.gross).toBe(25000);
    expect(s.deductions).toEqual([{ name: "Provident Fund (12%)", amount: 1800 }, { name: "Professional Tax", amount: 200 }]);
    expect(s.employer).toEqual([{ name: "Employer PF (3.67%)", amount: 550 }, { name: "Employer pension EPS (8.33%)", amount: 1250 }]);
    expect(s.net).toBe(23000);
  });
  it("cuts pay for loss of pay days", () => {
    const s = calculateSalary(base({ days: days(29) }));
    expect(s.earnings.map((e) => e.amount)).toEqual([14032, 5613, 3742]);
    expect(s.gross).toBe(23387);
  });
  it("pays warehouse overtime as half a day's pay per day", () => {
    const b = base();
    const s = calculateSalary({ ...b, days: { ...b.days, otHalfDays: 3 } });
    // 25,000 / days in month / 2 x 3
    expect(s.earnings.at(-1)).toEqual({ name: "Overtime (3 × half day)", amount: Math.round((25000 / b.days.inMonth / 2) * 3) });
    expect(s.gross).toBe(25000 + Math.round((25000 / b.days.inMonth / 2) * 3));
  });
  it("caps PF at the ceiling unless Full", () => {
    const st = { ...base().structure, earnings: [{ name: "Basic", amount: 40000 }] };
    expect(calculateSalary(base({ structure: st })).deductions[0].amount).toBe(3000);
    expect(calculateSalary(base({ structure: { ...st, pf: "FULL" } })).deductions[0].amount).toBe(4800);
  });
  it("takes ESI only up to the gross limit, rounding up", () => {
    const st = { ...base().structure, earnings: [{ name: "Basic", amount: 12345 }], esi: true, pf: "NO" as const };
    const s = calculateSalary(base({ structure: st }));
    expect(s.deductions.find((d) => d.name.startsWith("ESI"))?.amount).toBe(93);
    expect(s.employer.find((d) => d.name.startsWith("Employer ESI"))?.amount).toBe(402);
    const high = calculateSalary(base({ structure: { ...st, earnings: [{ name: "Basic", amount: 22000 }] } }));
    expect(high.deductions.some((d) => d.name.startsWith("ESI"))).toBe(false);
    expect(high.notes[0]).toMatch(/above/);
  });
  it("adds extras, PL encashment and TDS", () => {
    const s = calculateSalary(base({
      days: days(31, 31, 3),
      structure: { ...base().structure, tds: 1000 },
      adjustments: [{ name: "Bonus", amount: 2000, deduction: false }, { name: "Advance recovery", amount: 500, deduction: true }],
    }));
    expect(s.earnings.slice(3)).toEqual([{ name: "Leave encashment (3 PL)", amount: 1500 }, { name: "Bonus", amount: 2000 }]);
    expect(s.gross).toBe(28500);
    expect(s.deductions.map((d) => d.name)).toEqual(["Provident Fund (12%)", "Professional Tax", "Income Tax (TDS)", "Advance recovery"]);
    expect(s.net).toBe(28500 - 1800 - 200 - 1000 - 500);
  });
  it("lets a monthly TDS extra replace the fixed TDS", () => {
    const s = calculateSalary(base({ structure: { ...base().structure, tds: 1000 }, adjustments: [{ name: "TDS", amount: 3000, deduction: true }] }));
    expect(s.deductions.filter((d) => /TDS/.test(d.name))).toEqual([{ name: "TDS", amount: 3000 }]);
  });
});

describe("files", () => {
  it("builds a register with a column per pay head and totals", () => {
    const a = calculateSalary(base());
    const b = calculateSalary(base({ employee: { code: "2", name: "Ravi, K" }, adjustments: [{ name: "Bonus", amount: 100, deduction: false }] }));
    const lines = salaryRegisterCsv([a, b]).trim().split("\r\n");
    expect(lines[0]).toContain("Basic,HRA,Special Allowance,Bonus,Gross Earnings,Provident Fund (12%),Professional Tax,Total Deductions,Net Pay");
    expect(lines[2]).toContain('"Ravi, K"');
    expect(lines[3]).toMatch(/^,TOTAL,/);
    expect(lines[3]).toContain(",50100,");
  });
  it("writes rupees in words", () => {
    expect(rupeesInWords(23000)).toBe("Twenty Three Thousand Rupees Only");
    expect(rupeesInWords(1250075)).toBe("Twelve Lakh Fifty Thousand Seventy Five Rupees Only");
  });
});
