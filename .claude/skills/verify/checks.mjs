// Uses the HRM the way HR and staff do, on dummy data only. Run through verify.sh.
import { createRequire } from "node:module";
import { existsSync, readFileSync } from "node:fs";

const URL_ = process.env.VERIFY_URL, TMP = process.env.VERIFY_TMP;
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(URL_ ?? "")) throw new Error("Only runs against the local throwaway app. Use verify.sh.");
const { chromium } = createRequire(`${TMP}/tools/`)("playwright-core");

const chrome = [process.env.CHROME_PATH, "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium"].find((p) => p && existsSync(p));
const browser = await chromium.launch({ ...(chrome ? { executablePath: chrome } : { channel: "chrome" }), args: process.getuid?.() === 0 ? ["--no-sandbox"] : [] });

// ---------- helpers ----------
let passed = 0;
const failed = [], serverErrors = [];
const must = (ok, what) => { if (!ok) throw new Error(what); };
async function check(name, fn) {
  try { await fn(); passed++; console.log(`  ok    ${name}`); }
  catch (e) { failed.push(name); console.log(`  FAIL  ${name}\n        ${String(e.message ?? e).split("\n")[0]}`); }
}
async function person(options = {}) {
  const ctx = await browser.newContext({ baseURL: URL_, locale: "en-IN", timezoneId: "Asia/Kolkata", viewport: { width: 1280, height: 850 }, ...options });
  const page = await ctx.newPage();
  page.setDefaultTimeout(10_000);
  page.on("response", (r) => r.status() >= 500 && serverErrors.push(`${r.status()} ${new URL(r.url()).pathname}`));
  page.on("pageerror", (e) => serverErrors.push(`browser error on ${new URL(page.url()).pathname}: ${e.message}`));
  return page;
}
const at = (page) => new URL(page.url()).pathname;
/** Opens a page that needs sign-in. Being sent to /login is a failure, so a check can't pass just because nobody is signed in. */
async function open(page, path) {
  const r = await page.goto(path);
  must(at(page) !== "/login", `Not signed in when opening ${path}`);
  return r;
}
async function signIn(page, login, password) {
  await page.goto("/login");
  await page.fill('input[name="code"]', login);
  await page.fill('input[name="password"]', password);
  await Promise.all([page.waitForURL((u) => u.pathname !== "/login" || u.search.includes("error")), page.click('.auth-form button[type="submit"]')]);
}
/** Fills a form and sends it; each form answers by redirecting to ?msg=... */
async function send(page, form, values, button) {
  for (const [name, v] of Object.entries(values)) {
    const f = form.locator(`[name="${name}"]`);
    if (v?.buffer) await f.setInputFiles(v);
    else if ((await f.evaluate((el) => el.tagName)) === "SELECT") await f.selectOption(v instanceof RegExp ? await optionValue(f, v) : v);
    else await f.fill(v);
  }
  await Promise.all([
    page.waitForResponse((r) => r.request().method() === "POST"),
    form.locator(button ?? 'button:not([type="button"])').first().click(),
  ]);
  await page.waitForLoadState("networkidle");
}
async function optionValue(select, label) {
  for (const o of await select.locator("option").all()) if (label.test(await o.innerText())) return o.getAttribute("value");
  throw new Error(`No option like ${label}`);
}
const sees = async (page, text) => must(await page.getByText(text).first().waitFor({ timeout: 5000 }).then(() => true, () => false), `Expected to see "${text}" on ${at(page)}`);
const csv = (name, rows) => ({ name, mimeType: "text/csv", buffer: Buffer.from(rows.map((r) => r.join(",")).join("\n")) });
const card = (page, title) => page.locator("div.card", { has: page.getByRole("heading", { name: title }) }).last();

// ---------- dates and expected pay, worked out separately from the app ----------
const iso = (d) => d.toISOString().slice(0, 10);
const today = new Date(new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10) + "T00:00:00Z");
const monthStart = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 1, 1));
const month = iso(monthStart).slice(0, 7);
const daysInMonth = new Date(Date.UTC(monthStart.getUTCFullYear(), monthStart.getUTCMonth() + 1, 0)).getUTCDate();
const dates = Array.from({ length: daysInMonth }, (_, i) => `${month}-${String(i + 1).padStart(2, "0")}`);
const isSunday = (d) => new Date(`${d}T00:00:00Z`).getUTCDay() === 0;
const workdays = dates.filter((d) => !isSunday(d));
const absentDay = workdays[10];
let leaveDay = new Date(today.getTime() + 21 * 864e5);
if (leaveDay.getUTCDay() === 0) leaveDay = new Date(leaveDay.getTime() + 864e5);
const joined = `${today.getUTCFullYear() - 2}-01-15`;

const BASIC = 20000, HRA = 10000;
function expectedNet(paidDays) {
  const basic = Math.round((BASIC * paidDays) / daysInMonth), hra = Math.round((HRA * paidDays) / daysInMonth);
  return basic + hra - Math.round(basic * 0.12) - (month.endsWith("-02") ? 300 : 200); // PF 12% of Basic, professional tax
}
const rupees = (n) => n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// ---------- the checks ----------
const hr = await person(), ravi = await person(), meena = await person();
const ADMIN = process.env.ADMIN_PASSWORD;

console.log("\nSign-in");
await check("a wrong password is refused with a clear message", async () => {
  await signIn(hr, "ADMIN", "not-the-password");
  await sees(hr, "Wrong name or password");
});
await check("a signed-out visitor is sent to sign in", async () => {
  await ravi.goto("/admin/employees");
  must(at(ravi) === "/login", `Reached ${ravi.url()} without signing in`);
});
await check("HR can sign in", async () => {
  await signIn(hr, "ADMIN", ADMIN);
  must(at(hr) === "/", `Landed on ${hr.url()}`);
});
if (failed.length) { // nothing below can work, and its failures would hide the real one
  console.log(`\nStopped: sign-in is broken. See ${TMP}/app.log`);
  process.exit(1);
}

console.log("\nEmployees");
const add = async (values) => { await hr.goto("/admin/employees"); await send(hr, hr.locator("#add form"), values); };
await check("HR can add a department and a fingerprint machine", async () => {
  await hr.goto("/admin/setup");
  await send(hr, card(hr, "Departments").locator("form"), { name: "Dummy Stores" });
  await sees(hr, "Dummy Stores");
  await send(hr, hr.locator("form", { has: hr.locator('[name="serial"]') }), { serial: "DUMMY-001", name: "Dummy gate" });
  await sees(hr, "Dummy gate");
});
await check("add an employee with every optional box left blank", async () => {
  await add({ code: "V001", name: "Ravi Dummy", joinDate: joined, deviceUserId: "901", password: "Temp-Ravi-1" });
  await sees(hr, "Employee added.");
});
await check("add an employee with a department and a manager", async () => {
  await add({ code: "V002", name: "Meena Dummy", email: "meena@example.com", joinDate: joined, deviceUserId: "902", departmentId: /Dummy Stores/, managerId: /Dummy HR/, password: "Temp-Meena-1" });
  await sees(hr, "Employee added.");
});
await check("a repeated employee code is refused with a clear message", async () => {
  await add({ code: "V001", name: "Copy Dummy", joinDate: joined, password: "Temp-Copy-1" });
  await sees(hr, "already used");
  await hr.screenshot({ path: `${TMP}/shots/employees.png` });
});

console.log("\nFirst sign-in");
for (const [page, login, temp, own] of [[ravi, "ravi", "Temp-Ravi-1", "Dummy-Ravi-22"], [meena, "Meena", "Temp-Meena-1", "Dummy-Meena-22"]]) {
  await check(`${login} must choose a new password before anything else`, async () => {
    await signIn(page, login, temp);
    await page.goto("/leave");
    must(at(page) === "/password", "Could use the app with HR's temporary password");
    await send(page, page.locator("main form.stack"), { current: temp, next: own, confirm: own });
    await page.goto("/leave");
    must(at(page) === "/leave", "Still blocked after choosing a password");
  });
}

console.log("\nSign-in limit");
const wrongTry = async (page, login) => { await signIn(page, login, "not-the-password"); return new URL(page.url()).searchParams.get("error"); };
const visitor = await person();
await check("four wrong passwords, then the right one, still works and clears the count", async () => {
  for (let round = 0; round < 2; round++) {
    for (let i = 0; i < 4; i++) must((await wrongTry(visitor, "meena")) === "wrong", `Locked too early, on try ${i + 1}`);
    await signIn(visitor, "meena", "Dummy-Meena-22");
    must(at(visitor) === "/", "The right password was refused after four wrong ones");
    await visitor.context().clearCookies();
  }
});
await check("the fifth wrong password locks the login, even for the right password", async () => {
  // Capital letters, or the employee code instead of the name, must not give extra tries.
  for (const name of ["ravi", "RAVI", "V001", "v001"]) must((await wrongTry(visitor, name)) === "wrong", `Locked too early, at ${name}`);
  must((await wrongTry(visitor, "ravi")) === "locked", "Not locked after five wrong passwords");
  await sees(visitor, "this login is locked");
  await visitor.screenshot({ path: `${TMP}/shots/locked.png` });
  await signIn(visitor, "ravi", "Dummy-Ravi-22");
  must(at(visitor) === "/login", "The right password got in while locked");
});
await check("a lock does not sign out the person or affect anyone else", async () => {
  await open(ravi, "/leave");
  must(at(ravi) === "/leave", `Ravi was sent to ${at(ravi)}`);
  await signIn(visitor, "meena", "Dummy-Meena-22");
  must(at(visitor) === "/", "Meena cannot sign in while Ravi is locked");
  await visitor.context().clearCookies();
});
await check("HR sees the locked login and can unlock it", async () => {
  await open(hr, "/admin/employees");
  const row = hr.locator("tbody tr", { hasText: "Ravi Dummy" });
  must((await row.innerText()).includes("Login locked"), "The Employees page does not show the lock");
  const unlock = row.getByRole("button", { name: "Unlock" }), box = await unlock.boundingBox();
  must(box.x + box.width <= 1280, "The Unlock button is off the right edge of the screen");
  await hr.waitForTimeout(500); // let the page finish fading in
  await hr.screenshot({ path: `${TMP}/shots/employees-locked.png` });
  await send(hr, row.locator("form", { has: hr.getByRole("button", { name: "Unlock" }) }), {});
  await sees(hr, "Ravi Dummy can sign in again.");
  await signIn(visitor, "ravi", "Dummy-Ravi-22");
  must(at(visitor) === "/", "Still locked after HR unlocked it");
  await visitor.context().clearCookies();
});

console.log("\nFingerprint machine and attendance");
const punch = (serial, lines) => fetch(`${URL_}/iclock/cdata?SN=${serial}&table=ATTLOG&Stamp=1`, { method: "POST", body: lines.join("\n") + "\n" });
await check("an unknown machine is refused", async () => {
  const r = await punch("NOT-OURS", [`901\t${dates[0]} 09:30:00\t0\t1`]);
  must(r.status === 403, `Got ${r.status}`);
});
await check("a month of punches becomes attendance", async () => {
  const lines = workdays.flatMap((d) => ["901", "902"].flatMap((id) => (id === "902" && d === absentDay ? [] : [`${id}\t${d} 09:30:00\t0\t1`, `${id}\t${d} 18:45:00\t1\t1`])));
  const r = await punch("DUMMY-001", lines);
  must(r.status === 200, `Machine got ${r.status}`);
  const tile = (page, label) => page.locator(".tile", { hasText: label }).locator(".stat").first().innerText();
  // The app works attendance out just after answering the machine, so allow it a moment.
  let got = "";
  for (let i = 0; i < 40; i++) {
    await ravi.goto(`/attendance?month=${month}`); await meena.goto(`/attendance?month=${month}`);
    got = `Ravi ${await tile(ravi, "Present")} present, Meena ${await tile(meena, "Present")} present and ${await tile(meena, "Absent")} absent`;
    if (got === `Ravi ${workdays.length} present, Meena ${workdays.length - 1} present and 1 absent`) break;
    await new Promise((r) => setTimeout(r, 500));
  }
  must(got === `Ravi ${workdays.length} present, Meena ${workdays.length - 1} present and 1 absent`, `Got: ${got}`);
  await meena.screenshot({ path: `${TMP}/shots/attendance.png`, fullPage: true });
});
await check("sending the same punches again changes nothing", async () => {
  const r = await punch("DUMMY-001", [`901\t${workdays[0]} 09:30:00\t0\t1`]);
  must(r.status === 200, `Got ${r.status}`);
  await ravi.goto(`/attendance?month=${month}`);
  must((await ravi.locator(".tile", { hasText: "Present" }).locator(".stat").first().innerText()) === String(workdays.length), "Present days changed");
});

console.log("\nMonthly attendance report");
const reportPath = `/attendance/report?month=${month}`;
await check("each person's report points out their own absent day, and nobody else's", async () => {
  await open(meena, reportPath);
  const own = await meena.locator("main").innerText();
  must(own.includes("Please look at 1 day") && own.includes("Absent, counts as unpaid"), "Meena's absent day is not pointed out");
  await meena.screenshot({ path: `${TMP}/shots/report.png`, fullPage: true });
  for (const id of [1, 2, 3, 4]) {
    await open(ravi, `${reportPath}&emp=${id}`);
    must((await ravi.locator("main").innerText()).includes("Nothing to look at"), `Ravi sees another person's report with ?emp=${id}`);
  }
});
await check("last month can be answered and corrected only from the 1st to the 3rd", async () => {
  await open(ravi, reportPath);
  const button = ravi.getByRole("button", { name: "My attendance is right" });
  if (today.getUTCDate() > 3) {
    must((await button.count()) === 0, "The report can still be answered after the 3rd");
    await open(ravi, `/attendance?month=${month}`);
    await send(ravi, card(ravi, "Fix a missed or wrong punch").locator("form"), { date: workdays[0], inTime: "09:30", outTime: "18:30", reason: "Dummy" });
    await sees(ravi, "Corrections must be sent within");
  } else {
    await send(ravi, ravi.locator("form", { has: button }), {});
    await sees(ravi, "You said this month is right.");
    await open(hr, `/admin/reports?month=${month}`);
    await sees(hr, "Says it is right");
  }
});

console.log("\nLeave");
const balance = async (page) => { await page.goto("/leave"); return page.locator(".tile", { hasText: "Paid leave" }).locator(".stat").innerText(); };
const applyForm = () => card(ravi, "Apply for leave").locator("form");
await check("HR can set an opening leave balance", async () => {
  await hr.goto("/admin/setup");
  await send(hr, card(hr, "Leave balance adjustment").locator("form"), { employeeId: /Ravi Dummy/, leaveTypeId: /^Paid leave$/, days: "5" });
  await sees(hr, "Leave balance updated.");
  must((await balance(ravi)) === "5", "Balance is not 5");
});
await check("more leave than the balance is refused", async () => {
  await ravi.goto("/leave");
  await send(ravi, applyForm(), { type: /^Paid leave$/, from: iso(leaveDay), to: iso(new Date(leaveDay.getTime() + 14 * 864e5)), reason: "Too long" });
  await sees(ravi, "Not enough leave balance");
});
await check("one day's leave goes to HR, is approved, and comes off the balance", async () => {
  await ravi.goto("/leave");
  await send(ravi, applyForm(), { type: /^Paid leave$/, from: iso(leaveDay), reason: "Dummy family function" });
  await sees(ravi, "Leave request sent");
  must((await balance(ravi)) === "5", "Balance changed before approval");
  await hr.goto("/approvals");
  const row = hr.locator("tr", { hasText: "Dummy family function" });
  await hr.screenshot({ path: `${TMP}/shots/approvals.png` });
  await send(hr, row, {}, "button.good");
  await hr.goto("/approvals");
  must((await row.count()) === 0, "Still waiting after approval");
  must((await balance(ravi)) === "4", `Balance is ${await balance(ravi)}, expected 4`);
  await sees(ravi, "Approved");
});
await check("the same day cannot be applied for twice", async () => {
  await ravi.goto("/leave");
  await send(ravi, applyForm(), { type: /^Paid leave$/, from: iso(leaveDay), reason: "Again" });
  await sees(ravi, "already have leave");
});

console.log(`\nSalary for ${month}`);
const payroll = `/admin/payroll?month=${month}`;
await check("HR can upload salary structures", async () => {
  await hr.goto(payroll);
  await send(hr, card(hr, "1. Salary structure").locator("form"), { file: csv("s.csv", [["code", "effective from", "gender", "Basic", "HRA", "PF", "ESI", "PT"], ["V001", month, "M", BASIC, HRA, "Y", "N", "Y"], ["V002", month, "M", BASIC, HRA, "Y", "N", "Y"]]) });
  await sees(hr, "Salary structure saved for 2 people.");
});
await check("pay is right for a full month and with one day absent", async () => {
  // Month end as HR does it: Re-process first, so Sundays and holidays without punches are counted.
  await hr.goto(`/admin/reports?month=${month}`);
  await send(hr, hr.locator("form", { has: hr.getByRole("button", { name: "Re-process" }) }), {});
  await hr.goto(payroll);
  await send(hr, hr.locator("form", { has: hr.getByRole("button", { name: /Work out/ }) }), {});
  await sees(hr, "Salary worked out for 2 people.");
  for (const [name, days] of [["Ravi Dummy", daysInMonth], ["Meena Dummy", daysInMonth - 1]]) {
    const cells = await hr.locator("tbody tr", { hasText: name }).first().locator("td").allInnerTexts();
    must(cells[1] === `${days} / ${daysInMonth}`, `${name}: paid days ${cells[1]}, expected ${days} / ${daysInMonth}`);
    must(cells[8].replace(/\D/g, "") === String(expectedNet(days)), `${name}: net pay ${cells[8]}, expected ${expectedNet(days)}`);
  }
  await hr.screenshot({ path: `${TMP}/shots/salary.png`, fullPage: true });
});
const publish = () => send(hr, hr.locator("form", { has: hr.getByRole("button", { name: "Publish slips" }) }), {});
await check("slips cannot be published, or seen by staff, before the month is locked", async () => {
  await hr.goto(payroll); await publish();
  await sees(hr, "before publishing slips");
  must((await ravi.goto(`/salary/${month}`)).status() === 404, "Employee opened an unpublished slip");
});
await check("HR locks the month and publishes the slips", async () => {
  await hr.goto(`/admin/reports?month=${month}`);
  const form = hr.locator("form", { has: hr.getByRole("button", { name: "Lock month" }) });
  if (await form.locator('[name="anyway"]').count()) await form.locator('[name="anyway"]').check();
  await send(hr, form, {}); await sees(hr, "Locked for payroll");
  await hr.goto(payroll); await publish(); await sees(hr, "Salary slips published");
});
await check("each employee sees their own slip with the right pay", async () => {
  for (const [page, name, days] of [[ravi, "Ravi Dummy", daysInMonth], [meena, "Meena Dummy", daysInMonth - 1]]) {
    await page.goto(`/salary/${month}`);
    const slip = await page.locator(".payslip").innerText();
    must(slip.includes(name) && slip.includes(rupees(expectedNet(days))), `Slip for ${name} does not show Rs ${rupees(expectedNet(days))}`);
  }
  await ravi.screenshot({ path: `${TMP}/shots/slip.png`, fullPage: true });
});

console.log("\nSalary payment file for Tally");
const payment = `/admin/payroll/payment?month=${month}`;
const PAY_DATE = iso(today);
const download = async (form) => {
  const [d] = await Promise.all([hr.waitForEvent("download"), form.locator("button").click()]);
  return { name: d.suggestedFilename(), xml: readFileSync(await d.path(), "utf8") };
};
await check("the file waits for the bank ledger name, and wrong bank details are refused", async () => {
  await open(hr, payment);
  must(await hr.locator("#pay-file button").isDisabled(), "Could download without a bank ledger name");
  await send(hr, hr.locator("#tally-names"), { bankLedger: "Dummy Bank & Co" });
  await sees(hr, "Tally names saved.");
  await hr.getByLabel("Bank account of Ravi Dummy").fill("1.23457E+11");
  await send(hr, hr.locator("#people"), {});
  await sees(hr, "Some bank details were not saved");
});
await check("HR can save bank details and a Tally ledger name", async () => {
  await open(hr, payment);
  await hr.getByLabel("Bank account of Ravi Dummy").fill("0000 0000 0001");
  await hr.getByLabel("IFSC of Ravi Dummy").fill("icic0000000");
  await hr.getByLabel("Tally ledger for Meena Dummy").fill("Meena D (Staff)");
  await send(hr, hr.locator("#people"), {});
  await sees(hr, "Ledger names and bank details saved.");
  must((await hr.getByLabel("Bank account of Ravi Dummy").inputValue()) === "000000000001", "Account number was not tidied and saved");
  await sees(hr, "No bank account or IFSC here for Meena Dummy");
  const box = await hr.locator("#people td.num").first().boundingBox();
  must(box.x + box.width <= 1280, "The Net pay column is off the right edge of the screen");
  await hr.waitForTimeout(500);
  await hr.screenshot({ path: `${TMP}/shots/tally-payment.png`, fullPage: true });
});
await check("the test file has one Rs 1 payment and does not count as the month's file", async () => {
  await hr.locator('#test-file [name="test"]').selectOption(await optionValue(hr.locator('#test-file [name="test"]'), /Ravi Dummy/));
  const { name, xml } = await download(hr.locator("#test-file"));
  must(name.includes("TEST") && (xml.match(/<VOUCHER /g) ?? []).length === 1 && xml.includes("<AMOUNT>-1.00</AMOUNT>"), `Unexpected test file ${name}`);
  await open(hr, payment);
  must((await hr.getByText("Already downloaded").count()) === 0, "The test counted as the real file");
});
await check("the payment file has everyone's net pay, ledger and bank details", async () => {
  const { xml } = await download(hr.locator("#pay-file"));
  for (const [ledger, days] of [["Ravi Dummy", daysInMonth], ["Meena D (Staff)", daysInMonth - 1]]) {
    const v = xml.split("<VOUCHER ").find((x) => x.includes(`<LEDGERNAME>${ledger}</LEDGERNAME>`));
    must(v?.includes(`<AMOUNT>-${expectedNet(days)}.00</AMOUNT>`), `${ledger} is not paid ${expectedNet(days)}`);
    must(v.includes("<LEDGERNAME>Dummy Bank &amp; Co</LEDGERNAME>") && v.includes(`<DATE>${PAY_DATE.replace(/-/g, "")}</DATE>`), `${ledger}: wrong bank ledger or date`);
  }
  must(xml.includes("<ACCOUNTNUMBER>000000000001</ACCOUNTNUMBER>") && xml.includes("<IFSCODE>ICIC0000000</IFSCODE>"), "Bank details missing");
});
await check("a second download of the same month must be confirmed", async () => {
  const r = await hr.request.post("/api/export/salary-payment", { form: { month, date: PAY_DATE }, maxRedirects: 0 });
  must(r.status() === 303 && r.headers().location.endsWith("msg=again"), `Second download answered ${r.status()}`);
  await open(hr, payment); await sees(hr, "Already downloaded on");
  await hr.locator('#pay-file [name="again"]').check();
  must((await download(hr.locator("#pay-file"))).xml.includes("<VOUCHER "), "Confirmed download has no entries");
});
await check("an employee cannot get the payment file", async () => {
  const r = await meena.request.post("/api/export/salary-payment", { form: { month, date: PAY_DATE }, maxRedirects: 0 });
  must(r.status() === 403, `Answered ${r.status()} to an employee`);
});

console.log("\nOnboarding, documents and policies");
const pdf = (text) => ({ name: "scan.pdf", mimeType: "application/pdf", buffer: Buffer.from(`%PDF-1.4\n% ${text}\n%%EOF`) });
const png = { name: "photo.png", mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64") };
const line = (page, title) => page.locator(".onb-row", { has: page.locator(`b:text-is("${title}")`) }).first();
const uploadAs = async (page, title, file, more = {}) => { await open(page, page === hr ? personPath : "/documents"); await send(page, line(page, title).locator(".upload-form").first(), { files: file, ...more }); };
let personPath = "";
await check("HR loads the recommended set, and staff see nothing until HR opens it", async () => {
  await open(hr, "/admin/onboarding");
  await send(hr, hr.locator("form", { has: hr.getByRole("button", { name: "Add the recommended set" }) }), {});
  await sees(hr, "The recommended set was added.");
  await open(meena, "/documents"); await sees(meena, "Nothing to do here yet");
  personPath = await hr.locator("tbody tr", { hasText: "Meena Dummy" }).locator("a.btn").getAttribute("href");
  must((await hr.locator("tbody tr", { hasText: "Dummy HR" }).count()) === 0, "The shared HR login is on the list of people");
});
await check("a policy with blanks cannot be published; filled in, it can", async () => {
  await open(hr, "/admin/onboarding/policies");
  await line(hr, "Warehouse: chemical handling and safety").getByRole("link", { name: "Open" }).click();
  await hr.waitForURL(/policies\/\d+/);
  const form = hr.locator("#text form.stack");
  await send(hr, form, {}, 'button[value="publish"]');
  await sees(hr, "Fill in every blank");
  await send(hr, form, { body: (await form.locator("textarea").inputValue()).replace(/\[\[[^\]]*\]\]/g, "Dummy person, 00000") }, 'button[value="publish"]');
  await sees(hr, "Published.");
  await open(hr, "/admin/onboarding/policies");
  await line(hr, "Attendance and leave policy").getByRole("link", { name: "Open" }).click();
  await hr.waitForURL(/policies\/\d+/);
  await send(hr, form, {}, 'button[value="publish"]');
  await sees(hr, "Published.");
  await open(meena, "/documents"); await sees(meena, "Nothing to do here yet");
});
await check("once open, each person gets the lines of their own department only", async () => {
  await open(hr, "/admin/onboarding");
  await send(hr, hr.locator("#open form"), {});
  await sees(hr, "Staff now see their list");
  await open(meena, "/documents"); await open(ravi, "/documents");
  const m = await meena.locator("main").innerText(), r = await ravi.locator("main").innerText();
  must(m.includes("Warehouse: chemical handling") && m.includes("Medical fitness certificate"), "Meena (Stores) does not get the warehouse lines");
  must(!r.includes("Warehouse") && !r.includes("Medical fitness") && r.includes("Attendance and leave policy"), "Ravi (no department) gets the wrong lines");
  must(!m.includes("Resume") && !m.includes("Accounts:"), "Meena gets new-joiner or Accounts lines");
  await meena.screenshot({ path: `${TMP}/shots/documents.png`, fullPage: true });
});
await check("a file that is not really a photo or PDF is refused, and so is a past end date", async () => {
  await uploadAs(meena, "PAN card", { name: "pan.pdf", mimeType: "application/pdf", buffer: Buffer.from("<html><script>1</script>") });
  await sees(meena, "Only photos (JPG or PNG) and PDF files");
  await uploadAs(meena, "Medical fitness certificate", pdf("fit"), { expiresOn: "2020-01-01" });
  await sees(meena, "Please give the date it is valid until");
});
let panFile = "";
await check("an uploaded paper goes to HR, comes back with a reason, and is accepted the second time", async () => {
  await uploadAs(meena, "PAN card", png);
  await sees(meena, "Sent to HR to check.");
  await open(hr, "/admin/onboarding"); await sees(hr, "1 document to check");
  await open(hr, personPath);
  const row = line(hr, "PAN card");
  await send(hr, row.locator("form.decide").first(), {}, 'button[value="reject"]');
  await sees(hr, "Please write a short reason");
  await send(hr, row.locator("form.decide").first(), { note: "Photo is dark" }, 'button[value="reject"]');
  await open(meena, "/documents"); await sees(meena, "HR says: Photo is dark");
  await uploadAs(meena, "PAN card", pdf("pan"));
  await open(hr, personPath);
  // Meena replaces it after HR opened the page: HR must not approve a copy they haven't seen.
  await line(meena, "PAN card").locator("details summary").click();
  await send(meena, line(meena, "PAN card").locator(".upload-form"), { files: pdf("pan two") });
  await send(hr, row.locator("form.decide").first(), {}, 'button[value="approve"]');
  await sees(hr, "A newer copy came in");
  await send(hr, row.locator("form.decide").first(), {}, 'button[value="approve"]');
  await sees(hr, "Marked as checked.");
  await open(meena, "/documents");
  must((await line(meena, "PAN card").locator(".upload-form").count()) === 0, "A checked paper can still be swapped");
  panFile = await line(meena, "PAN card").locator('a[href^="/api/files/"]').getAttribute("href");
});
await check("only the owner and HR can open a paper", async () => {
  const mine = await meena.request.get(panFile);
  must(mine.status() === 200 && (await mine.text()).includes("pan two") && mine.headers()["content-type"] === "application/pdf", "Meena can't open her own paper");
  must((await hr.request.get(panFile)).status() === 200, "HR can't open it");
  must((await ravi.request.get(panFile)).status() === 404, "Ravi can open Meena's paper");
  must((await fetch(`${URL_}${panFile}`, { redirect: "manual" })).status !== 200, "A signed-out visitor can open it");
});
await check("HR gives an appointment letter, ticks a step, and marks a paper as not needed", async () => {
  await open(hr, personPath);
  await send(hr, line(hr, "Appointment letter (signed copy)").locator(".upload-form").first(), { files: pdf("letter") });
  await sees(hr, "Saved.");
  await send(hr, line(hr, "Chemical safety induction done").locator('form:has(button[value="tick"])'), {});
  await sees(hr, "Ticked.");
  await line(hr, "Highest education certificate").locator(".more-actions summary").click();
  await send(hr, line(hr, "Highest education certificate").locator('form:has(button[value="waive"])'), { note: "Lost in flood" });
  await sees(hr, "Marked as not needed.");
  await hr.waitForTimeout(500);
  await hr.screenshot({ path: `${TMP}/shots/onboarding-person.png`, fullPage: true });
  await open(meena, "/documents"); await sees(meena, "From the company");
});
const policyLink = (page, title) => line(page, title).locator("a.btn");
let signedPath = "";
await check("signing needs the person's own name and password", async () => {
  await open(meena, "/documents");
  signedPath = await policyLink(meena, "Warehouse: chemical handling and safety").getAttribute("href");
  await open(meena, signedPath);
  const sign = async (name, password) => { await meena.locator('#sign [name="agree"]').check(); await send(meena, meena.locator("#sign form"), { name, ...(password ? { password } : {}) }); };
  await sign("Ravi Dummy", "Dummy-Meena-22"); await sees(meena, "Type your full name exactly");
  await sign("Meena Dummy", "not-the-password"); await sees(meena, "Nothing was signed");
  await sign("meena dummy", "Dummy-Meena-22"); await sees(meena, "Signed. Thank you.");
  // The second one, straight after, doesn't ask for the password again.
  await open(meena, await policyLink(meena, "Attendance and leave policy").getAttribute("href"));
  must((await meena.locator('#sign [name="password"]').count()) === 0, "Asks for the password again straight away");
  await sign("Meena Dummy"); await sees(meena, "Signed. Thank you.");
  await open(meena, signedPath); await sees(meena, "Signed by Meena Dummy (V002)");
  must((await meena.locator("#sign").count()) === 0, "Can sign twice");
  await meena.waitForTimeout(500);
  await meena.screenshot({ path: `${TMP}/shots/signed-policy.png`, fullPage: true });
});
await check("nobody can open another department's policy, a draft, or someone else's signature", async () => {
  must((await ravi.goto(signedPath)).status() === 404, "Ravi can read the warehouse policy");
  await open(meena, signedPath);
  for (const id of [1, 2, 3, 4]) { await open(meena, `${signedPath}?emp=${id}`); must((await meena.locator(".signed-box").innerText()).includes("Meena Dummy"), "Sees another person's signature"); }
  let seen = 0;
  for (let id = 1; id <= 12; id++) if ((await ravi.goto(`/documents/policy/${id}`)).status() === 200) seen++;
  must(seen === 1, `Ravi can open ${seen} policies, expected 1`);
});
await check("a new version is signed again and the old signature stays", async () => {
  await open(hr, "/admin/onboarding/policies");
  must((await line(hr, "Warehouse: chemical handling and safety").innerText()).includes("1 of 1 signed"), "Signed count is wrong");
  await line(hr, "Warehouse: chemical handling and safety").getByRole("link", { name: "Open" }).click();
  await hr.waitForURL(/policies\/\d+/);
  await send(hr, hr.locator('form:has(button:text("Change it"))'), {});
  await send(hr, hr.locator("#text form.stack"), { changeNote: "New spill kit place" }, 'button[value="publish"]');
  await sees(hr, "Published.");
  await open(meena, "/documents"); await sees(meena, "This is a new version.");
  await open(meena, signedPath); await sees(meena, "Signed by Meena Dummy");
});
await check("HR can download all signatures", async () => {
  const t = await (await hr.request.get("/api/export/signoffs")).text();
  must((t.match(/V002/g) ?? []).length === 2 && t.includes("Warehouse: chemical handling and safety"), "The signature list is wrong");
});
await check("the full backup has the uploaded papers", async () => {
  const { gunzipSync } = await import("node:zlib");
  const r = await hr.request.get("/api/export/backup");
  const sql = gunzipSync(await r.body()).toString();
  must(sql.includes(Buffer.from("% pan two").toString("hex")) && sql.includes("PostgreSQL database dump complete"), "Backup is incomplete");
});

console.log("\nPrivacy");
await check("an employee cannot open someone else's slip", async () => {
  for (const id of [1, 2, 3, 4]) {
    await open(meena, `/salary/${month}?emp=${id}`);
    const text = await meena.locator("main").innerText();
    must(!text.includes("Ravi Dummy"), `Meena can read Ravi's slip with ?emp=${id}`);
    must(text.includes("Meena Dummy"), `Meena does not get her own slip with ?emp=${id}`);
  }
});
await check("an employee cannot open any HR page or download", async () => {
  for (const p of ["/admin/employees", "/admin/payroll", "/admin/payroll/payment", "/admin/reports", "/admin/setup", "/admin/email", "/admin/phone-punch", "/admin/onboarding", "/admin/onboarding/checklist", "/admin/onboarding/policies", "/admin/onboarding/policies/1", personPath, "/approvals"]) {
    await open(meena, p);
    must(at(meena) === "/", `Employee reached ${p}`);
  }
  for (const p of ["salary", "salary-structures", "salary-extras", "opening-balances", "tally", "backup", "signoffs"]) {
    const r = await meena.request.get(`/api/export/${p}?month=${month}`);
    must(r.status() === 403, `/api/export/${p} answered ${r.status()} to an employee`);
  }
});

console.log("\nPhone (390 px wide)");
const phone = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 };
for (const [who, login, password, paths] of [
  ["employee", "ravi", "Dummy-Ravi-22", ["/", "/attendance", "/attendance/report", "/leave", "/salary", `/salary/${month}`, "/visits", "/documents", "/password"]],
  ["HR", "ADMIN", ADMIN, ["/", "/approvals", "/admin/employees", "/admin/reports", "/admin/payroll", "/admin/payroll/payment", "/admin/email", "/admin/setup", "/admin/phone-punch", "/admin/onboarding", "/admin/onboarding/checklist", "/admin/onboarding/policies", "/admin/onboarding/policies/1", personPath]],
]) {
  await check(`every ${who} page opens and fits the screen`, async () => {
    const page = await person(phone);
    await signIn(page, login, password);
    const bad = [];
    for (const p of paths) {
      const r = await open(page, p);
      await page.waitForLoadState("networkidle");
      const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      if (r.status() >= 400) bad.push(`${p} answered ${r.status()}`);
      else if (over > 1) bad.push(`${p} is ${over}px too wide`);
      await page.screenshot({ path: `${TMP}/shots/phone-${who}${p.replace(/\W+/g, "-")}.png` });
    }
    must(bad.length === 0, bad.join("; "));
  });
}
await check("no server or browser errors anywhere", async () => must(serverErrors.length === 0, [...new Set(serverErrors)].join("; ")));

await browser.close();
console.log(`\n${passed} passed, ${failed.length} failed. Screenshots: ${TMP}/shots`);
if (failed.length) { console.log(`Failed: ${failed.join("; ")}`); process.exit(1); }
