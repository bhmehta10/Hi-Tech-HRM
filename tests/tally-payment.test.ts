import { describe, expect, it } from "vitest";
import { checkPayments, ledgerFor, tallyPaymentXml, type SalaryPayment, type TallyPaymentSettings } from "../src/lib/domain/tally-payment";

const settings: TallyPaymentSettings = { bankLedger: "Dummy Bank A/c", voucherType: "Payment" };
const ravi: SalaryPayment = { code: "1", name: "Ravi Dummy", bankAccount: "000000000001", bankIfsc: "ICIC0000000", amount: 27400 };
const meena: SalaryPayment = { code: "2", name: "Meena Dummy", bankAccount: "000000000002", bankIfsc: "HDFC0000000", amount: 26512 };
const xml = (payments: SalaryPayment[], s = settings, batch = "2026-12") =>
  tallyPaymentXml({ batch, date: "2027-01-04", narration: "Salary for December 2026", payments, settings: s });
const all = (x: string, tag: string) => [...x.matchAll(new RegExp(`<${tag}>([^<]*)</${tag}>`, "g"))].map((m) => m[1]);

describe("tallyPaymentXml", () => {
  it("makes one balanced payment entry per person: ledger debited, bank credited", () => {
    const x = xml([ravi, meena]);
    expect(x.match(/<VOUCHER /g)).toHaveLength(2);
    expect(all(x, "LEDGERNAME")).toEqual(["Ravi Dummy", "Dummy Bank A/c", "Meena Dummy", "Dummy Bank A/c"]);
    expect(all(x, "ISDEEMEDPOSITIVE")).toEqual(["Yes", "No", "Yes", "No"]);
    // person, bank, bank allocation
    expect(all(x, "AMOUNT")).toEqual(["-27400.00", "27400.00", "27400.00", "-26512.00", "26512.00", "26512.00"]);
  });
  it("carries the bank details and the payment date", () => {
    const x = xml([ravi]);
    expect(all(x, "ACCOUNTNUMBER")).toEqual(["000000000001"]);
    expect(all(x, "IFSCODE")).toEqual(["ICIC0000000"]);
    expect(all(x, "PAYMENTFAVOURING")).toEqual(["Ravi Dummy"]);
    expect(all(x, "DATE")).toEqual(["20270104", "20270104"]);
  });
  it("gives the same ID for the same month and person, and a different one for a test", () => {
    const id = (x: string) => x.match(/REMOTEID="([^"]+)"/)![1];
    expect(id(xml([ravi]))).toBe(id(xml([{ ...ravi, amount: 5 }])));
    expect(id(xml([ravi]))).not.toBe(id(xml([meena])));
    expect(id(xml([ravi]))).not.toBe(id(xml([ravi], settings, "2027-01")));
    expect(id(xml([ravi]))).not.toBe(id(xml([ravi], settings, "test-2027-01-04")));
  });
  it("escapes names, and leaves out what isn't known", () => {
    const x = xml([{ code: "3", name: "A & B <Dümmy>", amount: 100 }], { ...settings, bankLedger: "R&D \"Bank\"" });
    expect(x).toContain("A &amp; B &lt;D&#252;mmy&gt;");
    expect(x).toContain("R&amp;D &quot;Bank&quot;");
    expect(x).not.toMatch(/ACCOUNTNUMBER|IFSCODE|TRANSFERMODE/);
  });
});

describe("ledgerFor", () => {
  it("uses the common ledger, then the person's own ledger, then their name", () => {
    expect(ledgerFor({ name: "Ravi", tallyLedger: "Ravi D" }, { salaryLedger: "Salary Payable" })).toBe("Salary Payable");
    expect(ledgerFor({ name: "Ravi", tallyLedger: "Ravi D" }, {})).toBe("Ravi D");
    expect(ledgerFor({ name: "Ravi" }, {})).toBe("Ravi");
  });
});

describe("checkPayments", () => {
  it("passes clean data", () => {
    expect(checkPayments([ravi, meena], settings)).toEqual({ payable: [ravi, meena], errors: [], warnings: [] });
  });
  it("stops on a missing bank ledger, a number Excel has mangled, and a wrong IFSC", () => {
    expect(checkPayments([ravi], { ...settings, bankLedger: " " }).errors).toHaveLength(1);
    expect(checkPayments([{ ...ravi, bankAccount: "1.23457E+11" }], settings).errors).toHaveLength(1);
    expect(checkPayments([{ ...ravi, bankIfsc: "ICICO000000" }], settings).errors).toHaveLength(1);
  });
  it("stops when two people share a ledger, unless one ledger is used for all", () => {
    const twins = [ravi, { ...meena, tallyLedger: "ravi dummy" }];
    expect(checkPayments(twins, settings).errors).toHaveLength(1);
    expect(checkPayments(twins, { ...settings, salaryLedger: "Salary Payable" }).errors).toHaveLength(0);
  });
  it("leaves out anyone with nothing to pay, and warns about missing or repeated accounts", () => {
    const r = checkPayments([ravi, { ...meena, amount: -50 }, { code: "3", name: "No Bank", amount: 10 }, { ...meena, code: "4", name: "Same", bankAccount: ravi.bankAccount }], settings);
    expect(r.payable.map((p) => p.code)).toEqual(["1", "3", "4"]);
    expect(r.errors).toEqual([]);
    expect(r.warnings).toHaveLength(3);
  });
});
