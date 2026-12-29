import { prisma } from "./db";
import { companyProfile } from "./company";
import { checkPayments, type SalaryPayment, type TallyPaymentSettings } from "../domain/tally-payment";

export async function tallySettings(): Promise<TallyPaymentSettings> {
  const c = await companyProfile();
  return {
    bankLedger: c.tallyBankLedger ?? "", salaryLedger: c.tallySalaryLedger ?? undefined,
    voucherType: c.tallyVoucherType, transferMode: c.tallyTransferMode ?? undefined,
  };
}

const bankOf = (e: { code: string; name: string; tallyLedger: string | null; bankAccount: string | null; bankIfsc: string | null }) => ({
  code: e.code, name: e.name, tallyLedger: e.tallyLedger ?? undefined,
  bankAccount: e.bankAccount ?? undefined, bankIfsc: e.bankIfsc ?? undefined,
});

/** The month's net pay with each person's bank details as they are now, so a corrected account number is used. */
export async function monthPayments(month: string) {
  const [settings, run] = await Promise.all([
    tallySettings(),
    prisma.payrollRun.findUnique({ where: { month }, include: { payslips: { include: { employee: true } } } }),
  ]);
  const slips = (run?.payslips ?? []).sort((a, b) =>
    Number(a.employee.code) - Number(b.employee.code) || a.employee.code.localeCompare(b.employee.code));
  const payments: SalaryPayment[] = slips.map((p) => ({ ...bankOf(p.employee), amount: Number(p.net) }));
  return { settings, run, payments, check: checkPayments(payments, settings) };
}

/** A Rs 1 payment to one person, for trying the import before a real salary run. */
export async function testPayment(employeeId: number) {
  const [settings, e] = await Promise.all([tallySettings(), prisma.employee.findFirst({ where: { id: employeeId, active: true } })]);
  if (!e) return null;
  const payments: SalaryPayment[] = [{ ...bankOf(e), amount: 1 }];
  return { settings, payments, check: checkPayments(payments, settings) };
}
