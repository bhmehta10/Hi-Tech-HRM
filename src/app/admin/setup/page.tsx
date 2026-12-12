import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/server/auth";
import { prisma } from "@/lib/server/db";
import { audit } from "@/lib/server/audit";
import { recentDeviceHits, recentUnknownDevices } from "@/lib/server/device-service";
import { parseAttlog } from "@/lib/domain/essl";
import { processDate, reprocessFrom } from "@/lib/server/attendance-service";
import { BALANCE_TRACKED } from "@/lib/domain/leave-policy";
import { openingBalanceReason, parseOpeningBalances } from "@/lib/domain/opening-balance";
import { dateOnly, istDateString } from "@/lib/domain/time";
import { fmtDay, fmtStamp } from "@/components/format";
import { Alert, CardHead } from "@/components/ui";
import { PageHead } from "@/components/ui";
import { COMPANY_FIELDS, companyProfile } from "@/lib/server/company";
import { Icon } from "@/components/Icon";

export const dynamic = "force-dynamic";

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export default async function SetupPage({ searchParams }: { searchParams: Promise<{ msg?: string }> }) {
  await requireUser(["ADMIN"]);
  const { msg } = await searchParams;
  const ob = msg?.match(/^ob-(\d+)-(\d+)-(\d+)$/);
  const obMsg = msg === "ob-invalid" ? "Choose a file to upload." : ob
    ? `Opening balances saved for ${ob[1]} ${ob[1] === "1" ? "person" : "people"}.` +
      (ob[2] !== "0" ? ` ${ob[2]} code(s) didn't match anyone.` : "") +
      (ob[3] !== "0" ? ` ${ob[3]} row(s) were skipped (repeated code, or a number that isn't whole or half days).` : "")
    : undefined;
  const [devices, holidays, shifts, departments, employees, leaveTypes, latestPunches, everyone] = await Promise.all([
    prisma.device.findMany({ orderBy: { serial: "asc" } }),
    prisma.holiday.findMany({ where: { date: { gte: dateOnly(`${new Date().getFullYear()}-01-01`) } }, orderBy: { date: "asc" } }),
    prisma.shift.findMany({ orderBy: { name: "asc" } }),
    prisma.department.findMany({ orderBy: { name: "asc" } }),
    prisma.employee.findMany({ where: { active: true }, orderBy: { code: "asc" } }),
    prisma.leaveType.findMany({ where: { active: true, code: { in: [...BALANCE_TRACKED] } }, orderBy: { id: "asc" } }),
    prisma.rawPunch.findMany({ where: { source: "device" }, orderBy: { receivedAt: "desc" }, take: 10 }),
    prisma.employee.findMany({ where: { deviceUserId: { not: null } }, select: { deviceUserId: true, name: true, active: true } }),
  ]);
  const company = await companyProfile();
  const byDeviceId = new Map(everyone.map((e) => [e.deviceUserId as string, e]));

  async function addDevice(form: FormData) {
    "use server";
    const u = await requireUser(["ADMIN"]);
    const serial = String(form.get("serial") ?? "").trim();
    if (!serial) return;
    await prisma.device.upsert({ where: { serial }, create: { serial, name: String(form.get("name") || serial) }, update: {} });
    await audit(u.id, "create", "Device", serial);
    revalidatePath("/admin/setup");
  }

  async function addHoliday(form: FormData) {
    "use server";
    await requireUser(["ADMIN"]);
    const date = String(form.get("date"));
    const name = String(form.get("name") ?? "").trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !name) return;
    await prisma.holiday.upsert({ where: { date: dateOnly(date) }, create: { date: dateOnly(date), name }, update: { name } });
    await reprocessFrom(date);
    revalidatePath("/admin/setup");
  }

  async function saveShift(form: FormData) {
    "use server";
    await requireUser(["ADMIN"]);
    const time = (k: string) => { const v = String(form.get(k)); return /^\d{2}:\d{2}$/.test(v) ? v : null; };
    const startTime = time("startTime"), endTime = time("endTime");
    const name = String(form.get("name") ?? "").trim();
    if (!startTime || !endTime || !name) return;
    const data = {
      name, startTime, endTime,
      graceMinutes: Number(form.get("graceMinutes")) || 0,
      fullDayMinutes: Number(form.get("fullDayMinutes")) || 480,
      halfDayMinutes: Number(form.get("halfDayMinutes")) || 240,
      weeklyOffs: form.getAll("weeklyOffs").map(Number),
      latestStart: time("latestStart"),
      permissionMinutes: Number(form.get("permissionMinutes")) || 0,
      permissionsPerMonth: Number(form.get("permissionsPerMonth")) || 0,
      graceUsesPerMonth: Number(form.get("graceUsesPerMonth")) || 0,
      fixedEnd: form.get("fixedEnd") === "on",
      otHalfDayAfter: time("otHalfDayAfter"),
    };
    const id = Number(form.get("id"));
    if (id) await prisma.shift.update({ where: { id }, data });
    else await prisma.shift.create({ data });
    // New rules apply to this month's days straight away (locked months are left alone).
    if (id) await reprocessFrom(`${istDateString(new Date()).slice(0, 7)}-01`);
    revalidatePath("/admin/setup");
  }

  async function addDepartment(form: FormData) {
    "use server";
    await requireUser(["ADMIN"]);
    const name = String(form.get("name") ?? "").trim();
    if (name) await prisma.department.upsert({ where: { name }, create: { name }, update: {} });
    revalidatePath("/admin/setup");
  }

  async function uploadOpeningBalances(form: FormData) {
    "use server";
    const u = await requireUser(["ADMIN"]);
    const file = form.get("file");
    if (!(file instanceof File) || file.size === 0) redirect("/admin/setup?msg=ob-invalid");
    const { rows, rejected } = parseOpeningBalances(await file.text());
    const [emps, types] = await Promise.all([
      prisma.employee.findMany({ select: { id: true, code: true } }),
      prisma.leaveType.findMany({ where: { code: { in: [...BALANCE_TRACKED] } } }),
    ]);
    const byCode = new Map(emps.map((e) => [e.code.toLowerCase(), e.id]));
    const typeId = new Map(types.map((t) => [t.code, t.id]));
    const reason = openingBalanceReason();
    let done = 0, unknown = 0;
    for (const r of rows) {
      const employeeId = byCode.get(r.code.toLowerCase());
      if (!employeeId) { unknown++; continue; }
      for (const [code, days] of Object.entries(r.balances)) {
        const leaveTypeId = typeId.get(code);
        if (!leaveTypeId) continue;
        // Uploading again replaces the earlier opening balance instead of adding to it.
        await prisma.$transaction([
          prisma.leaveLedger.deleteMany({ where: { employeeId, leaveTypeId, reason } }),
          ...(days ? [prisma.leaveLedger.create({ data: { employeeId, leaveTypeId, days, reason } })] : []),
        ]);
      }
      done++;
    }
    await audit(u.id, "import", "LeaveLedger", 0, { openingBalances: done, unknown, rejected: rejected.length });
    redirect(`/admin/setup?msg=ob-${done}-${unknown}-${rejected.length}`);
  }

  async function saveCompany(form: FormData) {
    "use server";
    const u = await requireUser(["ADMIN"]);
    const data: Record<string, string | null> = {};
    for (const f of COMPANY_FIELDS) {
      const v = String(form.get(f.key) ?? "").trim();
      data[f.key] = f.key === "address" ? v : v || null;
    }
    if (!data.name) return;
    await prisma.companyProfile.upsert({ where: { id: 1 }, create: { id: 1, ...data, name: data.name }, update: { ...data, name: data.name } });
    await audit(u.id, "update", "CompanyProfile", 1);
    redirect("/admin/setup?msg=company");
  }

  async function adjustLeave(form: FormData) {
    "use server";
    const u = await requireUser(["ADMIN"]);
    const employeeId = Number(form.get("employeeId"));
    const leaveTypeId = Number(form.get("leaveTypeId"));
    const days = Number(form.get("days"));
    const note = String(form.get("note") ?? "").trim() || "Opening balance";
    if (!employeeId || !leaveTypeId || !Number.isFinite(days) || days === 0) return;
    await prisma.leaveLedger.create({ data: { employeeId, leaveTypeId, days, reason: `Adjustment: ${note}` } });
    await audit(u.id, "adjust", "LeaveLedger", employeeId, { leaveTypeId, days, note });
    redirect("/admin/setup?msg=leave-adjusted");
  }

  async function importPunches(form: FormData) {
    "use server";
    const u = await requireUser(["ADMIN"]);
    const file = form.get("file");
    if (!(file instanceof File) || file.size === 0) redirect("/admin/setup?msg=nofile");
    // Accepts the device's own attendance log export (tab separated) or CSV: user id, YYYY-MM-DD HH:MM:SS
    const body = (await file.text()).replace(/,/g, "\t");
    const { punches } = parseAttlog(body);
    const res = await prisma.rawPunch.createMany({
      data: punches.map((p) => ({ ...p, deviceSerial: "IMPORT", source: "csv" })),
      skipDuplicates: true,
    });
    await audit(u.id, "import", "RawPunch", undefined, { received: punches.length, added: res.count });
    const dates = [...new Set(punches.map((p) => istDateString(p.punchTime)))].sort();
    for (const d of dates) await processDate(d);
    redirect(`/admin/setup?msg=imported-${res.count}`);
  }

  return (
    <>
      <PageHead title="Setup" sub="Company details, devices, shifts, holidays, departments and opening leave balances.">
        <a href="/admin/phone-punch" className="btn secondary"><Icon name="pin" />Phone punch (warehouse)</a>
      </PageHead>

      <div className="card">
        <CardHead icon="building" title="Company details" />
        <p className="sub">Printed at the top and bottom of every salary slip. Leave a box empty to leave it off the slip.</p>
        {msg === "company" && <Alert>Company details saved.</Alert>}
        <form action={saveCompany}>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "14px 16px" }}>
            {COMPANY_FIELDS.map((f) => {
              const value = (company as Record<string, unknown>)[f.key];
              const v = typeof value === "string" ? value : "";
              return "multiline" in f ? (
                <label key={f.key} style={{ gridColumn: "1 / -1" }}>{f.label}<textarea name={f.key} defaultValue={v} rows={3} /></label>
              ) : (
                <label key={f.key}>{f.label}<input name={f.key} defaultValue={v} required={"required" in f} placeholder={"placeholder" in f ? f.placeholder : undefined} /></label>
              );
            })}
          </div>
          <div className="row" style={{ marginTop: 14 }}><span className="spacer" /><button className="secondary">Save company details</button></div>
        </form>
      </div>

      <div className="cols">
        <div className="card">
          <CardHead icon="device" title="Biometric devices" />
          <p className="sub">Point the machine&apos;s Cloud Server (ADMS) setting at this server, then add its serial number here.</p>
          {devices.length > 0 && (
            <div className="list" style={{ marginBottom: 16 }}>
              {devices.map((d) => {
                const stale = !d.lastSeenAt || Date.now() - d.lastSeenAt.getTime() > 30 * 60_000;
                return (
                  <div key={d.id}>
                    <span className={`dot ${stale ? "off" : ""}`} />
                    <div>
                      <b style={{ fontWeight: 600 }}>{d.name}</b>
                      <div className="muted">Serial {d.serial} · {d.lastSeenAt ? `last seen ${fmtStamp(d.lastSeenAt)}` : "never connected"}</div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
          {recentUnknownDevices().length > 0 && (
            <Alert kind="warn">
              A machine tried to connect with a serial number that is not registered here:{" "}
              {recentUnknownDevices().map((u) => `${u.serial} (last tried ${fmtStamp(u.at)}, ${u.count} times)`).join("; ")}.
              If this is your machine, add that exact serial below.
            </Alert>
          )}
          <details style={{ marginBottom: 16 }}>
            <summary>Connection log ({recentDeviceHits().length} recent requests since the server last restarted)</summary>
            {recentDeviceHits().length === 0 ? (
              <p className="muted">No machine has contacted the server since it last restarted.</p>
            ) : (
              <div className="list">
                {recentDeviceHits().map((h, i) => (
                  <div key={i}>
                    <div>
                      <b style={{ fontWeight: 600 }}>{fmtStamp(h.at)}</b> · {h.result}
                      <div className="muted">
                        {h.method} {h.path} · serial {h.serial ?? "none"} · from {h.ip ?? "unknown"}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </details>
          <details style={{ marginBottom: 16 }}>
            <summary>Latest punches from the machine ({latestPunches.length})</summary>
            {latestPunches.length === 0 ? (
              <p className="muted">No punches have arrived from a machine yet.</p>
            ) : (
              <div className="list">
                {latestPunches.map((p) => {
                  const emp = byDeviceId.get(p.deviceUserId);
                  return (
                    <div key={p.id}>
                      <div>
                        <b style={{ fontWeight: 600 }}>{fmtStamp(p.punchTime)}</b> · machine user ID {p.deviceUserId} ·{" "}
                        {emp ? `${emp.name}${emp.active ? "" : " (inactive)"}` : "no employee has this Device user ID yet"}
                        <div className="muted">received {fmtStamp(p.receivedAt)}</div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </details>
          <form action={addDevice} className="inline">
            <label className="grow">Serial number<input name="serial" required /></label>
            <label className="grow">Name<input name="name" placeholder="Main gate" /></label>
            <button><Icon name="plus" />Add device</button>
          </form>
          <hr />
          <CardHead icon="upload" title="Import punches from a file" />
          <p className="sub">For older logs exported from the machine or eTimeTrackLite (CSV: user id, date and time).</p>
          {msg?.startsWith("imported-") && <Alert>{msg.slice(9)} new punches imported and processed.</Alert>}
          {msg === "nofile" && <Alert kind="error">Please choose a file first.</Alert>}
          <form action={importPunches} className="inline">
            <input type="file" name="file" accept=".txt,.dat,.csv" required />
            <button className="secondary">Import</button>
          </form>
        </div>

        <div className="card">
          <CardHead icon="sun" title="Holidays" />
          {holidays.length === 0 ? <p className="muted">No holidays added for this year yet.</p> : (
            <div className="list" style={{ marginBottom: 16 }}>
              {holidays.map((h) => <div key={h.id}><b style={{ fontWeight: 600, minWidth: 110 }}>{fmtDay(h.date)}</b><span>{h.name}</span></div>)}
            </div>
          )}
          <form action={addHoliday} className="inline">
            <label>Date<input type="date" name="date" required /></label>
            <label className="grow">Name<input name="name" placeholder="e.g. Diwali" required /></label>
            <button className="secondary">Add holiday</button>
          </form>
        </div>
      </div>

      <div className="card">
        <CardHead icon="clock" title="Shifts" />
        <p className="sub">
          Working hours and weekly offs. For flexi timing, fill in &quot;Latest start&quot;: Start is then the earliest counted
          start, the day runs &quot;Full day&quot; minutes from the first punch, grace forgives a small shortfall a few times a month,
          and permissions cover late coming or early going. Set &quot;Flexi day ends&quot; to &quot;At the End time&quot; when everyone must stay
          until the End time however early they came (warehouse). &quot;Half-day overtime if out after&quot; adds half a day&apos;s pay for each
          full day the last punch is later than that time; leave it empty for no overtime. Saving a shift recalculates this month&apos;s attendance.
        </p>
        {[...shifts, null].map((s) => (
          <form key={s?.id ?? "new"} action={saveShift} className="shift-box">
            <input type="hidden" name="id" value={s?.id ?? ""} />
            <div className="fields" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(130px, 1fr))", gap: "14px 16px", alignItems: "end" }}>
              <label>{s ? "Shift name" : "New shift name"}<input name="name" defaultValue={s?.name} placeholder="e.g. Night" required /></label>
              <label>Start<input type="time" name="startTime" defaultValue={s?.startTime} required /></label>
              <label>End<input type="time" name="endTime" defaultValue={s?.endTime} required /></label>
              <label>Grace (min)<input type="number" name="graceMinutes" defaultValue={s?.graceMinutes ?? 10} /></label>
              <label>Full day (min)<input type="number" name="fullDayMinutes" defaultValue={s?.fullDayMinutes ?? 480} /></label>
              <label>Half day (min)<input type="number" name="halfDayMinutes" defaultValue={s?.halfDayMinutes ?? 240} /></label>
              <label>Latest start (flexi)<input type="time" name="latestStart" defaultValue={s?.latestStart ?? ""} /></label>
              <label>Permission (min)<input type="number" name="permissionMinutes" defaultValue={s?.permissionMinutes ?? 120} /></label>
              <label>Permissions / month<input type="number" name="permissionsPerMonth" defaultValue={s?.permissionsPerMonth ?? 2} /></label>
              <label>Grace uses / month<input type="number" name="graceUsesPerMonth" defaultValue={s?.graceUsesPerMonth ?? 3} /></label>
              <label>Half-day overtime if out after<input type="time" name="otHalfDayAfter" defaultValue={s?.otHalfDayAfter ?? ""} /></label>
              <label>Flexi day ends<select name="fixedEnd" defaultValue={s?.fixedEnd ? "on" : "off"}><option value="off">Full day from first punch</option><option value="on">At the End time</option></select></label>
            </div>
            <div className="row" style={{ marginTop: 14 }}>
              <div>
                <div className="field-title">Weekly off</div>
                <div className="checks">
                  {WEEKDAYS.map((w, i) => (
                    <label key={w}>
                      <input type="checkbox" name="weeklyOffs" value={i} defaultChecked={s ? s.weeklyOffs.includes(i) : i === 0} />{w}
                    </label>
                  ))}
                </div>
              </div>
              <span className="spacer" />
              <button className={s ? "secondary" : undefined}>{s ? "Save changes" : "Add shift"}</button>
            </div>
          </form>
        ))}
      </div>

      <div className="cols">
        <div className="card">
          <CardHead icon="calendar" title="Upload opening leave balances" />
          <p className="sub">
            Each person&apos;s unused leave as on {openingBalanceReason().replace("Opening balance as on ", "")}, before this system started crediting leave.
            Download the list, fill in the PL and SL/CL columns (half days as .5, leave a cell blank to skip it), save as CSV and upload.
            Uploading again replaces the earlier figures.
          </p>
          {obMsg && <Alert>{obMsg}</Alert>}
          <p><a href="/api/export/opening-balances">Download the list to fill in</a></p>
          <form action={uploadOpeningBalances} className="inline">
            <input type="file" name="file" accept=".csv,.txt" required />
            <button className="secondary">Upload</button>
          </form>
        </div>

        <div className="card">
          <CardHead icon="calendar" title="Leave balance adjustment" />
          <p className="sub">For opening balances when you start, or corrections. Negative days reduce the balance.</p>
          {msg === "leave-adjusted" && <Alert>Leave balance updated.</Alert>}
          <form action={adjustLeave} className="fields">
            <label>Employee<select name="employeeId">{employees.map((e) => <option key={e.id} value={e.id}>{e.code} · {e.name}</option>)}</select></label>
            <label>Leave type<select name="leaveTypeId">{leaveTypes.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
            <label>Days<input type="number" name="days" step="0.5" required /></label>
            <label>Note<input name="note" placeholder="Opening balance" /></label>
            <button className="secondary">Save</button>
          </form>
        </div>

        <div className="card">
          <CardHead icon="building" title="Departments" />
          {departments.length === 0 ? <p className="muted">None yet.</p> : (
            <div className="chips" style={{ marginBottom: 16 }}>{departments.map((d) => <span key={d.id} className="badge plain">{d.name}</span>)}</div>
          )}
          <form action={addDepartment} className="inline">
            <label className="grow">Name<input name="name" placeholder="e.g. Accounts" required /></label>
            <button className="secondary">Add department</button>
          </form>
        </div>
      </div>
    </>
  );
}
