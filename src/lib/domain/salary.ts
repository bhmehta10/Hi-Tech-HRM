// Salary structures, the monthly salary calculation and the salary register for Tally.
// Rules (Maharashtra, December 2026):
// - Each earning is paid for paid days: monthly amount x paid days / days in month, rounded to the rupee.
// - PF: employee 12% of earned Basic + DA. "Y" caps the wage at the EPF ceiling, "Full" uses the whole amount.
//   Employer pays the same 12% (8.33% to pension, capped at the ceiling, and the rest to PF).
// - ESI: when the fixed monthly gross is at most the ESI limit, employee 0.75% and employer 3.25% of earned gross,
//   rounded up to the next rupee.
// - Professional tax (Maharashtra) on the month's earned gross, by gender; February is Rs 300 in the top slab.
// - PL encashed at year end is paid at monthly Basic + DA / 30 per day.
import { splitLine } from "./employee-import";

export const PF_RATE = 0.12;
export const EPS_RATE = 0.0833;
/** EPF wage ceiling, raised from Rs 15,000 to Rs 25,000 from 17 Sep 2026 (S.O. 5109(E)). */
export const PF_WAGE_CEILING = 25000;
export const ESI_EMPLOYEE_RATE = 0.0075;
export const ESI_EMPLOYER_RATE = 0.0325;
export const ESI_GROSS_LIMIT = 21000;
export const ENCASHMENT_DIVISOR = 30;

export type PfMode = "NO" | "CAPPED" | "FULL";
export type Gender = "M" | "F";

export interface Amount { name: string; amount: number }

export interface SalaryStructureInput {
  code: string;
  effectiveFrom: string; // YYYY-MM-01
  earnings: Amount[]; // fixed monthly amounts
  pf: PfMode;
  esi: boolean;
  pt: boolean;
  tds: number;
  annualCtc?: number;
  gender?: Gender;
  designation?: string;
  pan?: string;
  uan?: string;
  esiNumber?: string;
  bankAccount?: string;
  bankIfsc?: string;
}

// ---------- reading the upload ----------

const norm = (h: string) => h.toLowerCase().replace(/[^a-z0-9]/g, "");

type Field =
  | "code" | "name" | "effectiveFrom" | "pf" | "esi" | "pt" | "tds" | "annualCtc" | "gender"
  | "designation" | "pan" | "uan" | "esiNumber" | "bankAccount" | "bankIfsc" | "gross" | "skip";

const FIELDS: Record<string, Field> = {
  code: "code", employeecode: "code", empcode: "code", id: "code", employeeid: "code",
  name: "name", employeename: "name", fullname: "name",
  effectivefrom: "effectiveFrom", from: "effectiveFrom", effectivemonth: "effectiveFrom", applicablefrom: "effectiveFrom", wef: "effectiveFrom",
  pf: "pf", pfapplicable: "pf", epf: "pf",
  esi: "esi", esic: "esi", esiapplicable: "esi",
  pt: "pt", professionaltax: "pt", ptapplicable: "pt",
  tds: "tds", monthlytds: "tds", incometax: "tds", tdspermonth: "tds",
  ctc: "annualCtc", annualctc: "annualCtc", ctcperannum: "annualCtc", ctcannual: "annualCtc", yearlyctc: "annualCtc",
  gender: "gender", sex: "gender",
  designation: "designation", title: "designation", role: "designation",
  pan: "pan", panno: "pan", pannumber: "pan",
  uan: "uan", uanno: "uan", uannumber: "uan",
  esino: "esiNumber", esinumber: "esiNumber", ipnumber: "esiNumber", esicno: "esiNumber",
  bankaccount: "bankAccount", bankaccountno: "bankAccount", accountno: "bankAccount", accountnumber: "bankAccount", bankacno: "bankAccount", acno: "bankAccount",
  ifsc: "bankIfsc", ifsccode: "bankIfsc", bankifsc: "bankIfsc",
  // A total column is ignored: the gross is always the sum of the parts.
  gross: "gross", grosssalary: "gross", monthlygross: "gross", total: "gross", grosspermonth: "gross", totalearnings: "gross",
  department: "skip", status: "skip", remarks: "skip", notes: "skip",
};

const YES = /^(y|yes|true|1|applicable)$/i;
const NO = /^(n|no|false|0|na|n\/a|not applicable|-)?$/i;

function parseMonth(v: string, fallback: string): string | undefined {
  const s = v.trim();
  if (!s) return fallback;
  let m = s.match(/^(\d{4})-(\d{1,2})(?:-\d{1,2})?$/);
  if (m) return `${m[1]}-${m[2].padStart(2, "0")}-01`;
  m = s.match(/^(?:\d{1,2}[-/.])?(\d{1,2})[-/.](\d{4})$/);
  if (m) return `${m[2]}-${m[1].padStart(2, "0")}-01`;
  const months = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
  m = s.toLowerCase().match(/^(?:\d{1,2}[- ])?([a-z]{3})[a-z]*[- ,']*(\d{2}|\d{4})$/);
  if (m && months.includes(m[1])) {
    const y = m[2].length === 2 ? `20${m[2]}` : m[2];
    return `${y}-${String(months.indexOf(m[1]) + 1).padStart(2, "0")}-01`;
  }
  return undefined;
}

const money = (v: string) => Number(v.replace(/[₹,\s]|rs\.?/gi, ""));

/**
 * One row per employee. Known headings (code, PF, ESI, PT, TDS, CTC, PAN ...) are read as such;
 * every other heading with numbers under it is a fixed monthly earning, e.g. Basic, HRA, Conveyance.
 */
export function parseSalaryStructures(body: string, defaultMonth: string): {
  rows: SalaryStructureInput[]; rejected: string[]; earningHeads: string[];
} {
  const lines = body.replace(/^﻿/, "").split(/\r?\n/).filter((l) => l.trim());
  const rows: SalaryStructureInput[] = [];
  const rejected: string[] = [];
  if (lines.length === 0) return { rows, rejected, earningHeads: [] };

  const sep = lines[0].includes("\t") ? "\t" : lines[0].includes(";") && !lines[0].includes(",") ? ";" : ",";
  const heads = splitLine(lines[0], sep);
  const fields = heads.map((h) => FIELDS[norm(h)]);
  const codeCol = fields.indexOf("code");
  // An unknown heading is an earning only if everything under it is a number; text columns are ignored.
  const data = lines.slice(1).map((l) => splitLine(l, sep));
  const numeric = (i: number) => data.every((c) => { const v = (c[i] ?? "").trim(); return !v || Number.isFinite(money(v)); });
  const earningCols = heads.map((h, i) => (!fields[i] && h.trim() && numeric(i) ? i : -1)).filter((i) => i >= 0);
  if (codeCol < 0 || earningCols.length === 0) return { rows, rejected: lines, earningHeads: [] };

  const seen = new Set<string>();
  for (const line of lines.slice(1)) {
    const cells = splitLine(line, sep);
    const get = (f: Field) => { const i = fields.indexOf(f); return i >= 0 ? (cells[i] ?? "") : ""; };
    const code = cells[codeCol];
    const effectiveFrom = parseMonth(get("effectiveFrom"), `${defaultMonth}-01`);
    if (!code || !effectiveFrom || seen.has(code.toLowerCase())) { rejected.push(line); continue; }

    let bad = false;
    const earnings: Amount[] = [];
    for (const i of earningCols) {
      const v = (cells[i] ?? "").trim();
      if (!v) continue;
      const n = money(v);
      if (!Number.isFinite(n) || n < 0 || n > 10_000_000) { bad = true; break; }
      if (n > 0) earnings.push({ name: heads[i].trim(), amount: Math.round(n * 100) / 100 });
    }
    const pfRaw = get("pf").trim();
    const pf: PfMode | undefined = /^(full|actual|uncapped|full basic)$/i.test(pfRaw) ? "FULL" : YES.test(pfRaw) || /^capped$/i.test(pfRaw) ? "CAPPED" : NO.test(pfRaw) ? "NO" : undefined;
    const flag = (f: Field, dflt: boolean) => { const v = get(f).trim(); return v === "" ? dflt : YES.test(v) ? true : NO.test(v) ? false : undefined; };
    const esi = flag("esi", false), pt = flag("pt", true);
    const tdsRaw = get("tds").trim(), ctcRaw = get("annualCtc").trim();
    const tds = tdsRaw ? money(tdsRaw) : 0;
    const annualCtc = ctcRaw ? money(ctcRaw) : undefined;
    const g = get("gender").trim().toLowerCase();
    const gender: Gender | undefined = /^(m|male|man)$/.test(g) ? "M" : /^(f|female|woman)$/.test(g) ? "F" : undefined;
    if (bad || earnings.length === 0 || pf === undefined || esi === undefined || pt === undefined ||
      !Number.isFinite(tds) || tds < 0 || (annualCtc !== undefined && (!Number.isFinite(annualCtc) || annualCtc < 0))) {
      rejected.push(line);
      continue;
    }
    seen.add(code.toLowerCase());
    const opt = (f: Field) => get(f).trim() || undefined;
    rows.push({
      code, effectiveFrom, earnings, pf, esi, pt, tds, annualCtc, gender,
      designation: opt("designation"), pan: opt("pan")?.toUpperCase(), uan: opt("uan"),
      esiNumber: opt("esiNumber"), bankAccount: opt("bankAccount"), bankIfsc: opt("bankIfsc")?.toUpperCase(),
    });
  }
  return { rows, rejected, earningHeads: earningCols.map((i) => heads[i].trim()) };
}

// ---------- monthly extras (bonus, arrears, advance recovery ...) ----------

export interface Adjustment { code: string; name: string; amount: number; deduction: boolean }

const DEDUCTION_WORDS = /deduct|advance|recover|loan|fine|penalty|tds|income ?tax|canteen|less/i;

/** One row per employee; each heading is an extra earning, or a deduction if its name says so. */
export function parseAdjustments(body: string): { rows: Adjustment[]; rejected: string[]; codes: string[] } {
  const lines = body.replace(/^﻿/, "").split(/\r?\n/).filter((l) => l.trim());
  const rows: Adjustment[] = [];
  const rejected: string[] = [];
  const codes: string[] = [];
  if (lines.length === 0) return { rows, rejected, codes };
  const sep = lines[0].includes("\t") ? "\t" : lines[0].includes(";") && !lines[0].includes(",") ? ";" : ",";
  const heads = splitLine(lines[0], sep);
  const fields = heads.map((h) => FIELDS[norm(h)]);
  const codeCol = fields.indexOf("code");
  // "tds" here is an extra deduction for this month, so it stays an amount column.
  const amountCols = heads.map((h, i) => ((!fields[i] || fields[i] === "tds") && h ? i : -1)).filter((i) => i >= 0);
  if (codeCol < 0 || amountCols.length === 0) return { rows, rejected: lines, codes };
  const seen = new Set<string>();
  for (const line of lines.slice(1)) {
    const cells = splitLine(line, sep);
    const code = cells[codeCol];
    if (!code || seen.has(code.toLowerCase())) { rejected.push(line); continue; }
    const mine: Adjustment[] = [];
    let bad = false;
    for (const i of amountCols) {
      const v = (cells[i] ?? "").trim();
      if (!v) continue;
      const n = money(v);
      if (!Number.isFinite(n) || n < 0) { bad = true; break; }
      if (n > 0) mine.push({ code, name: heads[i].trim(), amount: Math.round(n * 100) / 100, deduction: DEDUCTION_WORDS.test(heads[i]) });
    }
    if (bad) { rejected.push(line); continue; }
    seen.add(code.toLowerCase());
    codes.push(code);
    rows.push(...mine);
  }
  return { rows, rejected, codes };
}

// ---------- the calculation ----------

const isPfWage = (name: string) => /^(basic|da|dearness)/i.test(name.trim()) || /^basic ?(\+|and|&) ?da$/i.test(name.trim());

/** Maharashtra professional tax for a month's gross. */
export function maharashtraPt(gross: number, gender: Gender | undefined, month: string): number {
  const feb = month.endsWith("-02");
  if (gender === "F") return gross > 25000 ? (feb ? 300 : 200) : 0;
  if (gross > 10000) return feb ? 300 : 200;
  if (gross > 7500) return 175;
  return 0;
}

export interface SlipLine { name: string; full?: number; amount: number }

export interface SlipData {
  month: string;
  employee: {
    code: string; name: string; designation?: string; department?: string; joinDate?: string;
    pan?: string; uan?: string; esiNumber?: string; bankAccount?: string; bankIfsc?: string;
  };
  days: { inMonth: number; paid: number; lop: number; present: number; paidLeave: number; weeklyOffsHolidays: number; plEncashed: number; otHalfDays?: number };
  earnings: SlipLine[];
  deductions: SlipLine[];
  employer: SlipLine[];
  gross: number;
  totalDeductions: number;
  net: number;
  annualCtc?: number;
  notes: string[];
}

export interface CalcInput {
  month: string;
  employee: SlipData["employee"];
  structure: Pick<SalaryStructureInput, "earnings" | "pf" | "esi" | "pt" | "tds" | "gender" | "annualCtc">;
  days: SlipData["days"];
  adjustments: Omit<Adjustment, "code">[];
}

const r0 = (n: number) => Math.round(n);

export function calculateSalary(input: CalcInput): SlipData {
  const { month, structure: s, days } = input;
  const factor = days.inMonth ? Math.max(0, Math.min(1, days.paid / days.inMonth)) : 0;
  const notes: string[] = [];

  const earnings: SlipLine[] = s.earnings.map((e) => ({ name: e.name, full: e.amount, amount: r0(e.amount * factor) }));
  const fullGross = s.earnings.reduce((n, e) => n + e.amount, 0);
  const pfWageFull = s.earnings.filter((e) => isPfWage(e.name)).reduce((n, e) => n + e.amount, 0);
  const pfWageEarned = earnings.filter((e) => isPfWage(e.name)).reduce((n, e) => n + e.amount, 0);

  if (days.plEncashed > 0) {
    const basis = pfWageFull || fullGross;
    earnings.push({ name: `Leave encashment (${days.plEncashed} PL)`, amount: r0((basis / ENCASHMENT_DIVISOR) * days.plEncashed) });
  }
  // Warehouse overtime: half a day's pay (monthly gross / days in month / 2) for each day.
  if (days.otHalfDays && days.otHalfDays > 0 && days.inMonth) {
    earnings.push({ name: `Overtime (${days.otHalfDays} × half day)`, amount: r0((fullGross / days.inMonth / 2) * days.otHalfDays) });
  }
  for (const a of input.adjustments.filter((a) => !a.deduction)) earnings.push({ name: a.name, amount: r0(a.amount) });

  const gross = earnings.reduce((n, e) => n + e.amount, 0);
  const deductions: SlipLine[] = [];
  const employer: SlipLine[] = [];

  if (s.pf !== "NO") {
    if (pfWageFull === 0) notes.push("PF is on but there is no Basic or DA column, so no PF was taken.");
    const wage = s.pf === "CAPPED" ? Math.min(pfWageEarned, PF_WAGE_CEILING) : pfWageEarned;
    const ee = r0(wage * PF_RATE);
    if (ee > 0) {
      deductions.push({ name: "Provident Fund (12%)", amount: ee });
      const eps = r0(Math.min(wage, PF_WAGE_CEILING) * EPS_RATE);
      employer.push({ name: "Employer PF (3.67%)", amount: ee - eps });
      employer.push({ name: "Employer pension EPS (8.33%)", amount: eps });
    }
  }
  if (s.esi) {
    if (fullGross <= ESI_GROSS_LIMIT) {
      // Encashment is not ESI wages; other earnings this month are.
      const esiWage = gross - earnings.filter((e) => e.name.startsWith("Leave encashment")).reduce((n, e) => n + e.amount, 0);
      const ee = Math.ceil(esiWage * ESI_EMPLOYEE_RATE);
      if (ee > 0) deductions.push({ name: "ESI (0.75%)", amount: ee });
      const er = Math.ceil(esiWage * ESI_EMPLOYER_RATE);
      if (er > 0) employer.push({ name: "Employer ESI (3.25%)", amount: er });
    } else {
      notes.push(`ESI is on but the monthly gross is above Rs ${ESI_GROSS_LIMIT.toLocaleString("en-IN")}, so no ESI was taken.`);
    }
  }
  if (s.pt) {
    if (!s.gender) notes.push("Gender not given; professional tax worked out on the men's slab.");
    const pt = maharashtraPt(gross, s.gender, month);
    if (pt > 0) deductions.push({ name: "Professional Tax", amount: pt });
  }
  const tdsExtra = input.adjustments.filter((a) => a.deduction && /tds|income ?tax/i.test(a.name));
  if (tdsExtra.length === 0 && s.tds > 0) deductions.push({ name: "Income Tax (TDS)", amount: r0(s.tds) });
  for (const a of input.adjustments.filter((a) => a.deduction)) deductions.push({ name: a.name, amount: r0(a.amount) });

  let totalDeductions = deductions.reduce((n, d) => n + d.amount, 0);
  if (totalDeductions > gross) notes.push("Deductions are more than the pay for this month; please check.");
  const net = gross - totalDeductions;
  totalDeductions = Math.round(totalDeductions);

  return {
    month, employee: input.employee, days, earnings, deductions, employer,
    gross, totalDeductions, net, annualCtc: s.annualCtc, notes,
  };
}

// ---------- files ----------

function csvCell(v: string | number | undefined): string {
  const str = v === undefined ? "" : String(v);
  return /[",\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
}
const csv = (rows: (string | number | undefined)[][]) => rows.map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";

/** Salary register for Tally: one row per employee, one column per pay head, with totals. */
export function salaryRegisterCsv(slips: SlipData[]): string {
  const earn: string[] = [], ded: string[] = [], emp: string[] = [];
  const add = (list: string[], name: string) => { if (!list.includes(name)) list.push(name); };
  for (const s of slips) {
    s.earnings.forEach((e) => add(earn, e.name));
    s.deductions.forEach((d) => add(ded, d.name));
    s.employer.forEach((d) => add(emp, d.name));
  }
  const pick = (lines: SlipLine[], name: string) => lines.filter((l) => l.name === name).reduce((n, l) => n + l.amount, 0);
  const head = ["Employee Code", "Employee Name", "Designation", "Days in Month", "Paid Days", "LOP Days",
    ...earn, "Gross Earnings", ...ded, "Total Deductions", "Net Pay", ...emp, "Bank Account", "IFSC", "PAN", "UAN"];
  const body = slips.map((s) => [
    s.employee.code, s.employee.name, s.employee.designation, s.days.inMonth, s.days.paid, s.days.lop,
    ...earn.map((n) => pick(s.earnings, n)), s.gross, ...ded.map((n) => pick(s.deductions, n)), s.totalDeductions, s.net,
    ...emp.map((n) => pick(s.employer, n)), s.employee.bankAccount, s.employee.bankIfsc, s.employee.pan, s.employee.uan,
  ]);
  const sum = (f: (s: SlipData) => number) => slips.reduce((n, s) => n + f(s), 0);
  const total = ["", "TOTAL", "", "", "", "",
    ...earn.map((n) => sum((s) => pick(s.earnings, n))), sum((s) => s.gross),
    ...ded.map((n) => sum((s) => pick(s.deductions, n))), sum((s) => s.totalDeductions), sum((s) => s.net),
    ...emp.map((n) => sum((s) => pick(s.employer, n))), "", "", "", ""];
  return csv([head, ...body, total]);
}

export const STRUCTURE_TEMPLATE_HEADS = [
  "code", "name", "effective from", "designation", "gender", "Basic", "HRA", "Conveyance", "Special Allowance",
  "annual CTC", "PF", "ESI", "PT", "TDS", "PAN", "UAN", "ESI No", "Bank Account", "IFSC",
];

export function structureTemplateCsv(rows: (string | number | undefined)[][], heads = STRUCTURE_TEMPLATE_HEADS): string {
  return csv([heads, ...rows]);
}

/** Indian number words for the net pay on the slip, e.g. "Twenty Three Thousand Four Hundred Rupees Only". */
export function rupeesInWords(n: number): string {
  const ones = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve",
    "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
  const tens = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
  const two = (x: number) => (x < 20 ? ones[x] : `${tens[Math.floor(x / 10)]} ${ones[x % 10]}`.trim());
  const three = (x: number) => [x >= 100 ? `${ones[Math.floor(x / 100)]} Hundred` : "", two(x % 100)].filter(Boolean).join(" ");
  let v = Math.round(Math.abs(n));
  if (v === 0) return "Zero Rupees Only";
  const parts: string[] = [];
  const crore = Math.floor(v / 10_000_000); v %= 10_000_000;
  const lakh = Math.floor(v / 100_000); v %= 100_000;
  const thousand = Math.floor(v / 1000); v %= 1000;
  if (crore) parts.push(`${three(crore)} Crore`);
  if (lakh) parts.push(`${two(lakh)} Lakh`);
  if (thousand) parts.push(`${two(thousand)} Thousand`);
  if (v) parts.push(three(v));
  return `${n < 0 ? "Minus " : ""}${parts.join(" ")} Rupees Only`;
}
