// Reads an employee list exported from the old attendance software (CSV or tab separated).
// Needs a code and a name per row; other columns are optional and matched by their heading.

export type ImportedEmployee = {
  code: string;
  name: string;
  deviceUserId: string;
  joinDate?: string; // YYYY-MM-DD
  phone?: string;
  email?: string;
  department?: string;
  active: boolean;
};

type Column = Exclude<keyof ImportedEmployee, "active"> | "status";

const HEADINGS: Record<string, Column> = {
  code: "code", employeecode: "code", empcode: "code", id: "code", employeeid: "code",
  name: "name", employeename: "name", fullname: "name",
  deviceuserid: "deviceUserId", deviceid: "deviceUserId", devicecode: "deviceUserId", employeecodeindevice: "deviceUserId",
  joindate: "joinDate", joiningdate: "joinDate", doj: "joinDate", dateofjoining: "joinDate",
  phone: "phone", mobile: "phone", contactno: "phone", mobileno: "phone",
  email: "email", emailid: "email",
  department: "department", departmentname: "department",
  status: "status", employmentstatus: "status",
};

export function splitLine(line: string, sep: string): string[] {
  const out: string[] = [];
  let cur = "", quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted) {
      if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (c === '"') quoted = false;
      else cur += c;
    } else if (c === '"') quoted = true;
    else if (c === sep) { out.push(cur); cur = ""; }
    else cur += c;
  }
  out.push(cur);
  return out.map((v) => v.trim());
}

/** Accepts YYYY-MM-DD, DD-MM-YYYY or DD/MM/YYYY (optionally followed by a time). */
export function parseJoinDate(v: string): string | undefined {
  const s = v.trim().split(/[ T]/)[0];
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  let y: number, mo: number, d: number;
  if (m) [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  else if ((m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/))) [d, mo, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
  else return undefined;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (y < 1950 || dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return undefined;
  return dt.toISOString().slice(0, 10);
}

export function parseEmployeeList(body: string): { employees: ImportedEmployee[]; rejected: string[] } {
  const lines = body.replace(/^﻿/, "").split(/\r?\n/).filter((l) => l.trim());
  const employees: ImportedEmployee[] = [];
  const rejected: string[] = [];
  if (lines.length === 0) return { employees, rejected };

  const sep = lines[0].includes("\t") ? "\t" : lines[0].includes(";") && !lines[0].includes(",") ? ";" : ",";
  const first = splitLine(lines[0], sep);
  const mapped = first.map((h) => HEADINGS[h.toLowerCase().replace(/[^a-z]/g, "")]);
  const hasHeader = mapped.includes("code") && mapped.includes("name");
  const columns: (Column | undefined)[] = hasHeader ? mapped : ["code", "name"];
  const seen = new Set<string>();

  for (const line of lines.slice(hasHeader ? 1 : 0)) {
    const cells = splitLine(line, sep);
    const row: Partial<Record<Column, string>> = {};
    columns.forEach((col, i) => { if (col && cells[i]) row[col] = cells[i]; });
    const code = row.code, name = row.name;
    if (!code || !name || seen.has(code.toLowerCase())) { rejected.push(line); continue; }
    seen.add(code.toLowerCase());
    const email = row.email && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(row.email) ? row.email.toLowerCase() : undefined;
    employees.push({
      code, name,
      deviceUserId: row.deviceUserId || code,
      joinDate: row.joinDate ? parseJoinDate(row.joinDate) : undefined,
      phone: row.phone, email,
      // "Default" is the old software's placeholder, not a real department
      department: row.department && row.department.toLowerCase() !== "default" ? row.department : undefined,
      active: !/^(resigned|left|inactive|terminated|no|0)$/i.test(row.status ?? ""),
    });
  }
  return { employees, rejected };
}
