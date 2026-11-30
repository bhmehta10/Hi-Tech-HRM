import { describe, expect, it } from "vitest";
import { parseEmployeeList, parseJoinDate } from "../src/lib/domain/employee-import";

describe("parseEmployeeList", () => {
  it("reads a headed CSV and uses the code as the device ID", () => {
    const body = '﻿Employee Code,Employee Name,Department,DOJ,Mobile\r\n1,"Shah, Ramesh",Accounts,15/04/2019,9800000000\r\n2,Meena Patel,,2021-07-01,\r\n';
    const { employees, rejected } = parseEmployeeList(body);
    expect(rejected).toEqual([]);
    expect(employees).toHaveLength(2);
    expect(employees[0]).toMatchObject({ code: "1", name: "Shah, Ramesh", deviceUserId: "1", department: "Accounts", joinDate: "2019-04-15", phone: "9800000000" });
    expect(employees[1]).toMatchObject({ code: "2", name: "Meena Patel", joinDate: "2021-07-01" });
    expect(employees[1].department).toBeUndefined();
  });

  it("reads a plain two-column list without headings", () => {
    const { employees } = parseEmployeeList("7\tAsha\n8\tVikram\n");
    expect(employees.map((e) => [e.code, e.name, e.deviceUserId])).toEqual([["7", "Asha", "7"], ["8", "Vikram", "8"]]);
  });

  it("handles the eTimeTrackLite export: placeholder dates, Default department, resigned staff", () => {
    const body = "code,name,department,designation,join_date,gender,phone,status\n2,jitendra,Default,,1900-01-01,Male,,Working\n6,6,Default,,1900-01-01,Male,,Resigned\n";
    const { employees, rejected } = parseEmployeeList(body);
    expect(rejected).toEqual([]);
    expect(employees[0]).toMatchObject({ code: "2", name: "jitendra", active: true });
    expect(employees[0].joinDate).toBeUndefined();
    expect(employees[0].department).toBeUndefined();
    expect(employees[1].active).toBe(false);
  });

  it("rejects rows without a name and repeated codes", () => {
    const { employees, rejected } = parseEmployeeList("code,name\n1,Asha\n1,Asha again\n3,\n");
    expect(employees).toHaveLength(1);
    expect(rejected).toHaveLength(2);
  });
});

describe("parseJoinDate", () => {
  it("handles common formats and refuses nonsense", () => {
    expect(parseJoinDate("01-02-2020 00:00:00")).toBe("2020-02-01");
    expect(parseJoinDate("2020-2-1")).toBe("2020-02-01");
    expect(parseJoinDate("31/02/2020")).toBeUndefined();
    expect(parseJoinDate("soon")).toBeUndefined();
  });
});
