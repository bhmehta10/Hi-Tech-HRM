// Salary payment file for Tally: one payment voucher per employee, as Tally's own XML import format.
// The HRM only writes the file. Paying happens in Tally, through its connected bank.
//
// Bank details travel in BANKALLOCATIONS.LIST, the "Bank Allocations" screen of a payment voucher.
// "Inter Bank Transfer" is the name used in the XML for what Tally's screen calls "e-Fund Transfer".
import { createHash } from "node:crypto";

export const TRANSFER_MODES = ["NEFT", "IMPS", "RTGS"] as const;

export interface TallyPaymentSettings {
  bankLedger: string;
  /** One ledger for everyone; empty = each person's own ledger */
  salaryLedger?: string;
  voucherType: string;
  transferMode?: string;
}

export interface SalaryPayment {
  code: string;
  name: string;
  tallyLedger?: string;
  bankAccount?: string;
  bankIfsc?: string;
  amount: number;
}

export const cleanAccount = (v: string) => v.replace(/[\s-]/g, "");
export const cleanIfsc = (v: string) => v.replace(/\s/g, "").toUpperCase();
/** Indian account numbers are 9 to 18 digits. Catches Excel turning a long number into 1.23E+11. */
export const isAccount = (v: string) => /^\d{9,18}$/.test(v);
export const isIfsc = (v: string) => /^[A-Z]{4}0[A-Z0-9]{6}$/.test(v);

/** The ledger a person's payment is entered against. */
export const ledgerFor = (p: Pick<SalaryPayment, "name" | "tallyLedger">, s: Pick<TallyPaymentSettings, "salaryLedger">) =>
  s.salaryLedger?.trim() || p.tallyLedger?.trim() || p.name.trim();

export interface PaymentCheck {
  /** Payments that go in the file */
  payable: SalaryPayment[];
  /** Must be fixed before the file can be downloaded */
  errors: string[];
  /** Worth a look, but the file still works */
  warnings: string[];
}

export function checkPayments(all: SalaryPayment[], s: TallyPaymentSettings): PaymentCheck {
  const errors: string[] = [], warnings: string[] = [];
  if (!s.bankLedger.trim()) errors.push("Enter the name of your ICICI ledger in Tally.");
  const payable = all.filter((p) => p.amount > 0);
  for (const p of all.filter((p) => p.amount <= 0)) warnings.push(`${p.name} has nothing to be paid this month and is left out.`);

  const seen = new Map<string, string>();
  const missing: string[] = [];
  for (const p of payable) {
    const acc = p.bankAccount ?? "", ifsc = p.bankIfsc ?? "";
    if (acc && !isAccount(acc)) errors.push(`${p.name}: the bank account number doesn't look right. It should be 9 to 18 digits.`);
    if (ifsc && !isIfsc(ifsc)) errors.push(`${p.name}: the IFSC doesn't look right. It should be 11 characters with a zero in the fifth place.`);
    if (!acc || !ifsc) missing.push(p.name);
    if (acc) {
      const other = seen.get(acc);
      if (other) warnings.push(`${p.name} and ${other} have the same bank account number.`);
      else seen.set(acc, p.name);
    }
  }
  if (missing.length) warnings.push(`No bank account or IFSC here for ${missing.join(", ")}. Tally will list them as incomplete until you fill the details in there.`);
  if (!s.salaryLedger?.trim()) {
    const ledgers = new Map<string, string>();
    for (const p of payable) {
      const l = ledgerFor(p, s).toLowerCase(), other = ledgers.get(l);
      if (other) errors.push(`${p.name} and ${other} have the same Tally ledger. Give each their own ledger name.`);
      else ledgers.set(l, p.name);
    }
  }
  return { payable, errors, warnings };
}

/** XML text; anything outside plain ASCII becomes a numeric code, so the file's encoding can't garble a name. */
function esc(v: string): string {
  return v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;")
    .replace(/[^\x00-\x7f]/gu, (c) => `&#${c.codePointAt(0)};`);
}

export interface PaymentFile {
  /** "2026-12", or "test-2026-12-29" for a trial file. Part of each entry's ID. */
  batch: string;
  /** Payment date, YYYY-MM-DD */
  date: string;
  /** e.g. "Salary for December 2026" */
  narration: string;
  payments: SalaryPayment[];
  settings: TallyPaymentSettings;
}

/**
 * The same person and batch always get the same REMOTEID, which is how Tally recognises a voucher it has
 * already imported. That depends on a Tally setting, so the HRM also asks before giving the file out twice.
 */
export function tallyPaymentXml({ batch, date, narration, payments, settings: s }: PaymentFile): string {
  const day = date.replace(/-/g, "");
  const type = s.voucherType.trim() || "Payment";
  const vouchers = payments.map((p) => {
    const id = `hitech-hrm-salary-${batch}-${p.code}`;
    const amount = p.amount.toFixed(2);
    const ledger = ledgerFor(p, s);
    const ref = createHash("sha256").update(id).digest("hex").slice(0, 16);
    const optional = (tag: string, v?: string) => (v ? `\n       <${tag}>${esc(v)}</${tag}>` : "");
    return `   <TALLYMESSAGE xmlns:UDF="TallyUDF">
    <VOUCHER REMOTEID="${esc(id)}" VCHTYPE="${esc(type)}" ACTION="Create" OBJVIEW="Accounting Voucher View">
     <DATE>${day}</DATE>
     <EFFECTIVEDATE>${day}</EFFECTIVEDATE>
     <NARRATION>${esc(`${narration} - ${p.name} (${p.code})`)}</NARRATION>
     <VOUCHERTYPENAME>${esc(type)}</VOUCHERTYPENAME>
     <PARTYLEDGERNAME>${esc(ledger)}</PARTYLEDGERNAME>
     <PERSISTEDVIEW>Accounting Voucher View</PERSISTEDVIEW>
     <ISINVOICE>No</ISINVOICE>
     <ALLLEDGERENTRIES.LIST>
      <LEDGERNAME>${esc(ledger)}</LEDGERNAME>
      <ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE>
      <ISPARTYLEDGER>Yes</ISPARTYLEDGER>
      <AMOUNT>-${amount}</AMOUNT>
     </ALLLEDGERENTRIES.LIST>
     <ALLLEDGERENTRIES.LIST>
      <LEDGERNAME>${esc(s.bankLedger.trim())}</LEDGERNAME>
      <ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE>
      <ISPARTYLEDGER>Yes</ISPARTYLEDGER>
      <AMOUNT>${amount}</AMOUNT>
      <BANKALLOCATIONS.LIST>
       <DATE>${day}</DATE>
       <INSTRUMENTDATE>${day}</INSTRUMENTDATE>
       <NAME>${esc(id)}</NAME>
       <TRANSACTIONTYPE>Inter Bank Transfer</TRANSACTIONTYPE>${optional("IFSCODE", p.bankIfsc)}${optional("ACCOUNTNUMBER", p.bankAccount)}
       <PAYMENTFAVOURING>${esc(p.name)}</PAYMENTFAVOURING>${optional("TRANSFERMODE", s.transferMode)}
       <UNIQUEREFERENCENUMBER>${ref}</UNIQUEREFERENCENUMBER>
       <STATUS>No</STATUS>
       <PAYMENTMODE>Transacted</PAYMENTMODE>
       <BANKPARTYNAME>${esc(ledger)}</BANKPARTYNAME>
       <AMOUNT>${amount}</AMOUNT>
      </BANKALLOCATIONS.LIST>
     </ALLLEDGERENTRIES.LIST>
    </VOUCHER>
   </TALLYMESSAGE>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>
<ENVELOPE>
 <HEADER>
  <TALLYREQUEST>Import Data</TALLYREQUEST>
 </HEADER>
 <BODY>
  <IMPORTDATA>
   <REQUESTDESC>
    <REPORTNAME>Vouchers</REPORTNAME>
   </REQUESTDESC>
   <REQUESTDATA>
${vouchers.join("\n")}
   </REQUESTDATA>
  </IMPORTDATA>
 </BODY>
</ENVELOPE>
`.replace(/\r?\n/g, "\r\n");
}
