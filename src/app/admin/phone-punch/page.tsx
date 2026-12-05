import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { Prisma } from "@prisma/client";
import { requireUser } from "@/lib/server/auth";
import { prisma } from "@/lib/server/db";
import { audit } from "@/lib/server/audit";
import { fmtDistance, parseCoordinates } from "@/lib/domain/geo";
import { fmtStamp } from "@/components/format";
import { Alert, CardHead, Empty, PageHead } from "@/components/ui";
import { Icon } from "@/components/Icon";
import { UseMyLocation } from "@/components/UseMyLocation";

export const dynamic = "force-dynamic";

const mapLink = (lat: number, lng: number) => `https://www.google.com/maps?q=${lat},${lng}`;
const radiusOf = (v: FormDataEntryValue | null) => Math.min(2000, Math.max(30, Math.round(Number(v) || 150)));

const REFUSED: Record<string, string> = {
  "too-far": "too far from the site",
  inaccurate: "location not clear enough",
  "no-sites": "no work site set up",
  "bad-position": "location could not be read",
};

export default async function PhonePunchPage({ searchParams }: { searchParams: Promise<{ msg?: string }> }) {
  await requireUser(["ADMIN"]);
  const { msg } = await searchParams;
  const [sites, employees, punches, refused] = await Promise.all([
    prisma.workSite.findMany({ orderBy: { name: "asc" } }),
    prisma.employee.findMany({ where: { active: true }, orderBy: { name: "asc" }, select: { id: true, name: true, code: true, locationPunch: true, deviceUserId: true } }),
    prisma.rawPunch.findMany({ where: { source: "location" }, orderBy: { punchTime: "desc" }, take: 30 }),
    prisma.auditLog.findMany({ where: { action: "phone-punch-refused" }, orderBy: { createdAt: "desc" }, take: 15 }),
  ]);
  const nameOf = new Map(employees.map((e) => [e.id, e.name]));
  const missing = [...new Set([...punches.map((p) => p.employeeId), ...refused.map((r) => r.actorId)].filter((id): id is number => !!id && !nameOf.has(id)))];
  if (missing.length) for (const e of await prisma.employee.findMany({ where: { id: { in: missing } } })) nameOf.set(e.id, e.name);
  const allowed = employees.filter((e) => e.locationPunch).length;

  async function saveSite(form: FormData) {
    "use server";
    const u = await requireUser(["ADMIN"]);
    const id = Number(form.get("id")) || null;
    const name = String(form.get("name") ?? "").trim();
    const at = parseCoordinates(String(form.get("coords") ?? ""));
    if (!name || !at) redirect("/admin/phone-punch?msg=site-invalid");
    const data = { name, ...at, radiusM: radiusOf(form.get("radiusM")), active: form.get("active") !== "off" };
    try {
      if (id) await prisma.workSite.update({ where: { id }, data });
      else await prisma.workSite.create({ data });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") redirect("/admin/phone-punch?msg=site-taken");
      throw err;
    }
    await audit(u.id, id ? "edit" : "create", "WorkSite", id ?? name, data);
    revalidatePath("/admin/phone-punch");
    redirect("/admin/phone-punch?msg=site-saved");
  }

  async function removeSite(form: FormData) {
    "use server";
    const u = await requireUser(["ADMIN"]);
    const id = Number(form.get("id"));
    if (!id) return;
    await prisma.workSite.delete({ where: { id } });
    await audit(u.id, "delete", "WorkSite", id);
    redirect("/admin/phone-punch?msg=site-removed");
  }

  async function saveAllowed(form: FormData) {
    "use server";
    const u = await requireUser(["ADMIN"]);
    const ids = form.getAll("emp").map(Number).filter(Boolean);
    await prisma.$transaction([
      prisma.employee.updateMany({ where: { id: { notIn: ids }, locationPunch: true }, data: { locationPunch: false } }),
      prisma.employee.updateMany({ where: { id: { in: ids } }, data: { locationPunch: true } }),
    ]);
    await audit(u.id, "edit", "Employee", undefined, { locationPunch: ids });
    revalidatePath("/admin/phone-punch");
    redirect(`/admin/phone-punch?msg=people-${ids.length}`);
  }

  const people = msg?.match(/^people-(\d+)$/)?.[1];

  return (
    <>
      <PageHead
        title="Phone punch"
        sub="For staff who work away from the fingerprint machine, such as at the warehouse. They press Punch in / Punch out on their phone, and it counts only when they are at a work site."
      >
        <a href="/admin/setup" className="btn secondary">Back to Setup</a>
      </PageHead>

      <div className="card">
        <CardHead icon="pin" title="Work sites" />
        <p className="sub">
          The easiest way: stand at the warehouse with your phone, open this page, press <b>Use my current location</b>, then Save.
          You can also paste a Google Maps link or the numbers (for example 19.2183, 72.9781). The circle size (radius) is how far from that point
          a punch still counts; 150 m suits most buildings.
        </p>
        {msg === "site-saved" && <Alert>Work site saved.</Alert>}
        {msg === "site-removed" && <Alert>Work site removed.</Alert>}
        {msg === "site-invalid" && <Alert kind="error">Please give a name and a location (a Google Maps link, or two numbers like 19.2183, 72.9781).</Alert>}
        {msg === "site-taken" && <Alert kind="error">A work site with that name already exists.</Alert>}

        {sites.length > 0 && (
          <div className="list" style={{ marginBottom: 16 }}>
            {sites.map((s) => (
              <details key={s.id}>
                <summary>
                  <b style={{ fontWeight: 600 }}>{s.name}</b> · {s.radiusM} m circle{" "}
                  {!s.active && <span className="badge plain">Switched off</span>}{" "}
                  <a href={mapLink(s.latitude, s.longitude)} target="_blank" rel="noreferrer">see on map</a>
                </summary>
                <form action={saveSite} className="fields" style={{ marginTop: 12 }}>
                  <input type="hidden" name="id" value={s.id} />
                  <label>Name<input name="name" defaultValue={s.name} required /></label>
                  <div className="full"><div className="field-title">Location</div><UseMyLocation name="coords" defaultValue={`${s.latitude}, ${s.longitude}`} /></div>
                  <label>Radius (metres)<input name="radiusM" type="number" min={30} max={2000} defaultValue={s.radiusM} required /></label>
                  <label>Status<select name="active" defaultValue={s.active ? "on" : "off"}><option value="on">On</option><option value="off">Switched off</option></select></label>
                  <div className="full form-actions"><button type="submit"><Icon name="check" />Save</button></div>
                </form>
                <form action={removeSite} style={{ marginTop: 8 }}>
                  <input type="hidden" name="id" value={s.id} />
                  <button className="danger small">Remove this site</button>
                </form>
              </details>
            ))}
          </div>
        )}

        <form action={saveSite} className="fields">
          <label>Name<input name="name" placeholder="e.g. Warehouse" required defaultValue={sites.length ? "" : "Warehouse"} /></label>
          <div className="full"><div className="field-title">Location</div><UseMyLocation name="coords" /></div>
          <label>Radius (metres)<input name="radiusM" type="number" min={30} max={2000} defaultValue={150} required /></label>
          <div className="full form-actions"><button type="submit"><Icon name="plus" />Add work site</button></div>
        </form>
      </div>

      <div className="card">
        <CardHead icon="users" title={`Who can punch from their phone (${allowed})`} />
        <p className="sub">
          Tick the warehouse staff. They will see a big <b>Punch in</b> button on their Home page after signing in on their phone.
          Their phone punches count exactly like fingerprint punches for late marks, half days, leave and salary.
        </p>
        {people !== undefined && <Alert>Saved. {people} {people === "1" ? "person" : "people"} can now punch from their phone.</Alert>}
        <form action={saveAllowed}>
          <div className="checks" style={{ marginBottom: 14 }}>
            {employees.map((e) => (
              <label key={e.id}><input type="checkbox" name="emp" value={e.id} defaultChecked={e.locationPunch} />{e.name}</label>
            ))}
          </div>
          <button type="submit" className="secondary"><Icon name="check" />Save list</button>
        </form>
      </div>

      <div className="card flush table-wrap">
        <div className="card-head"><h2><Icon name="clock" />Latest phone punches</h2></div>
        {punches.length === 0 ? (
          <Empty icon="pin">No phone punches yet.</Empty>
        ) : (
          <table>
            <thead><tr><th>When</th><th>Who</th><th>Site</th><th>Distance</th><th>Where</th></tr></thead>
            <tbody>
              {punches.map((p) => (
                <tr key={p.id}>
                  <td>{fmtStamp(p.punchTime)}</td>
                  <td>{p.employeeId ? nameOf.get(p.employeeId) ?? `#${p.employeeId}` : "–"}</td>
                  <td>{p.siteName ?? "–"}</td>
                  <td>{p.distanceM !== null ? fmtDistance(p.distanceM) : "–"}{p.accuracyM !== null ? <span className="muted"> (±{p.accuracyM} m)</span> : null}</td>
                  <td>{p.latitude !== null && p.longitude !== null ? <a href={mapLink(p.latitude, p.longitude)} target="_blank" rel="noreferrer">map</a> : "–"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {refused.length > 0 && (
        <div className="card">
          <CardHead icon="alert" title="Refused tries" />
          <p className="sub">Presses that were not counted, newest first. One now and then is normal (weak GPS); many from far away are worth a word.</p>
          <div className="list">
            {refused.map((r) => {
              const d = (r.detail ?? {}) as { reason?: string; distanceM?: number | null; site?: string | null };
              return (
                <div key={r.id}>
                  <div>
                    <b style={{ fontWeight: 600 }}>{fmtStamp(r.createdAt)}</b> · {r.actorId ? nameOf.get(r.actorId) ?? `#${r.actorId}` : "–"} ·{" "}
                    {REFUSED[d.reason ?? ""] ?? d.reason}
                    {typeof d.distanceM === "number" && d.site ? ` (${fmtDistance(d.distanceM)} from ${d.site})` : ""}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </>
  );
}
