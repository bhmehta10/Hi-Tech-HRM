// Reads opening leave balances (carried in from before the HRM started) from a CSV or tab separated file.
// One row per employee: their code, then a column per leave type. A blank cell leaves that balance alone.
import { CODES, POLICY_START_MONTH } from "./leave-policy";
import { splitLine } from "./employee-import";

export type OpeningBalanceRow = { code: string; balances: Record<string, number> };

const HEADINGS: Record<string, string> = {
  pl: CODES.pl, paidleave: CODES.pl, privilegeleave: CODES.pl, earnedleave: CODES.pl, el: CODES.pl,
  slcl: CODES.slcl, sickcasualleave: CODES.slcl, sickcasual: CODES.slcl, clsl: CODES.slcl,
  prob: CODES.probation, probation: CODES.probation, probationleave: CODES.probation,
  co: CODES.compOff, compoff: CODES.compOff,
};
const CODE_HEADINGS = new Set(["code", "employeecode", "empcode", "id", "employeeid"]);

/** The ledger note for an opening balance; re-uploading replaces entries with this note. */
export function openingBalanceReason(): string {
  const [y, m] = POLICY_START_MONTH.split("-").map(Number);
  const last = new Date(Date.UTC(y, m - 1, 0)); // day before the policy started
  const label = last.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  return `Opening balance as on ${label}`;
}

export function parseOpeningBalances(body: string): { rows: OpeningBalanceRow[]; rejected: string[] } {
  const lines = body.replace(/^﻿/, "").split(/\r?\n/).filter((l) => l.trim());
  const rows: OpeningBalanceRow[] = [];
  const rejected: string[] = [];
  if (lines.length === 0) return { rows, rejected };

  const sep = lines[0].includes("\t") ? "\t" : lines[0].includes(";") && !lines[0].includes(",") ? ";" : ",";
  const heads = splitLine(lines[0], sep).map((h) => h.toLowerCase().replace(/[^a-z]/g, ""));
  const codeCol = heads.findIndex((h) => CODE_HEADINGS.has(h));
  const typeCols = heads.map((h) => HEADINGS[h]);
  if (codeCol < 0 || !typeCols.some(Boolean)) return { rows, rejected: lines };

  const seen = new Set<string>();
  for (const line of lines.slice(1)) {
    const cells = splitLine(line, sep);
    const code = cells[codeCol];
    if (!code || seen.has(code.toLowerCase())) { rejected.push(line); continue; }
    const balances: Record<string, number> = {};
    let bad = false;
    typeCols.forEach((type, i) => {
      const v = cells[i];
      if (!type || v === undefined || v === "") return;
      const n = Number(v);
      // Half days are the smallest unit; balances above 100 are almost certainly a typo.
      if (!Number.isFinite(n) || n < 0 || n > 100 || Math.round(n * 2) !== n * 2) bad = true;
      else balances[type] = n;
    });
    if (bad) { rejected.push(line); continue; }
    seen.add(code.toLowerCase());
    if (Object.keys(balances).length) rows.push({ code, balances });
  }
  return { rows, rejected };
}
