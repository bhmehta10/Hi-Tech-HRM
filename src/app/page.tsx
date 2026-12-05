import Link from "next/link";
import { requireUser } from "@/lib/server/auth";
import { prisma } from "@/lib/server/db";
import { leaveBalances } from "@/lib/server/leave-service";
import { dateOnly, todayIst } from "@/lib/domain/time";
import { liveStatus, statusLabel, statusTone } from "@/components/StatusBadge";
import { fmtHours, fmtLong, fmtStamp, fmtTime } from "@/components/format";
import { CardHead, PageHead } from "@/components/ui";
import { PhonePunch } from "@/components/PhonePunch";
import { todaysPhonePunches } from "@/lib/server/location-punch";
import { istDateTime } from "@/lib/domain/time";

export const dynamic = "force-dynamic";

export default async function Home() {
  const user = await requireUser();
  const today = todayIst();
  const [mine, balances, me] = await Promise.all([
    prisma.attendanceDay.findUnique({ where: { employeeId_date: { employeeId: user.id, date: dateOnly(today) } } }),
    leaveBalances(user.id),
    prisma.employee.findUnique({ where: { id: user.id }, select: { locationPunch: true } }),
  ]);
  // Warehouse staff punch from their phone at the work site.
  const phonePunches = me?.locationPunch ? await todaysPhonePunches(user.id, istDateTime(today, "00:00")) : null;

  let team: { status: string; _count: number }[] = [];
  let pending = 0;
  let devices: { serial: string; name: string | null; lastSeenAt: Date | null }[] = [];
  if (user.role !== "EMPLOYEE") {
    const scope = user.role === "ADMIN" ? {} : { employee: { managerId: user.id } };
    const grouped = await prisma.attendanceDay.groupBy({
      by: ["status"], where: { date: dateOnly(today), ...scope }, _count: true,
    });
    // Today is still running, so show "At work" / "Not in yet" instead of missed punch / absent.
    const merged = new Map<string, number>();
    for (const g of grouped) merged.set(liveStatus(g.status, true), (merged.get(liveStatus(g.status, true)) ?? 0) + g._count);
    team = [...merged].map(([status, n]) => ({ status, _count: n }));
    const approverScope = user.role === "ADMIN" ? {} : { employee: { managerId: user.id } };
    pending =
      (await prisma.leaveRequest.count({ where: { status: "PENDING", ...approverScope } })) +
      (await prisma.regularisation.count({ where: { status: "PENDING", ...approverScope } }));
    if (user.role === "ADMIN") devices = await prisma.device.findMany({ orderBy: { serial: "asc" } });
  }

  const hour = Number(new Date().toLocaleString("en-GB", { hour: "2-digit", hour12: false, timeZone: "Asia/Kolkata" }));
  const greeting = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  const shown = balances.filter((b) => b.annualQuota.gt(0));

  return (
    <>
      <PageHead title={`${greeting}, ${user.name.split(" ")[0]}`} sub={fmtLong(today)} />

      <div className="card hero">
        <h2>Your day</h2>
        {mine ? (
          <>
            <div className="big">{statusLabel(liveStatus(mine.status, true))}</div>
            <div className="facts">
              <div className="fact"><b>{fmtTime(mine.firstIn)}</b><span>Punch in</span></div>
              <div className="fact"><b>{fmtTime(mine.lastOut)}</b><span>Punch out</span></div>
              <div className="fact"><b>{fmtHours(mine.workedMinutes)}</b><span>Worked</span></div>
              {mine.lateMinutes > 0 && <div className="fact"><b>{mine.lateMinutes}m</b><span>Late</span></div>}
            </div>
          </>
        ) : (
          <>
            <div className="big">No punch recorded yet</div>
            <p style={{ margin: 0, opacity: 0.85, position: "relative", zIndex: 1 }}>
              {phonePunches ? "Press Punch in below when you reach the work site." : "Punches from the device show up here within 15 minutes."}
            </p>
          </>
        )}
      </div>

      {phonePunches && (
        <div className="card">
          <CardHead icon="pin" title="Punch from your phone" />
          <PhonePunch punchedToday={phonePunches.length} lastPunch={phonePunches.at(-1)?.punchTime.toISOString() ?? null} />
        </div>
      )}

      <div className="cols">
        <div className="card">
          <CardHead icon="calendar" title="Leave balance">
            <Link href="/leave" className="btn small secondary">Apply for leave</Link>
          </CardHead>
          {shown.length === 0 ? (
            <p className="muted">No leave types set up yet.</p>
          ) : (
            <div className="grid">
              {shown.map((b) => (
                <div key={b.id} className="tile t-accent"><div className="stat">{String(b.balance)}</div><div className="label">{b.name}</div></div>
              ))}
            </div>
          )}
        </div>

        {user.role !== "EMPLOYEE" && (
          <div className="card">
            <CardHead icon="users" title={`${user.role === "ADMIN" ? "Company" : "My team"} today`}>
              <Link href="/approvals" className={`badge plain ${pending ? "s-PENDING" : ""}`}>
                {pending} pending approval{pending === 1 ? "" : "s"}
              </Link>
            </CardHead>
            {team.length === 0 ? (
              <p className="muted">No attendance processed yet today.</p>
            ) : (
              <div className="grid">
                {team.map((t) => (
                  <div key={t.status} className={`tile ${statusTone(t.status)}`}><div className="stat">{t._count}</div><div className="label">{statusLabel(t.status)}</div></div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {devices.length > 0 && (
        <div className="card">
          <CardHead icon="device" title="Biometric devices" />
          <div className="list">
            {devices.map((d) => {
              const stale = !d.lastSeenAt || Date.now() - d.lastSeenAt.getTime() > 30 * 60_000;
              return (
                <div key={d.serial}>
                  <span className={`dot ${stale ? "off" : ""}`} />
                  <div>
                    <b style={{ fontWeight: 600 }}>{d.name ?? d.serial}</b>
                    <div className="muted">{d.lastSeenAt ? `Last seen ${fmtStamp(d.lastSeenAt)}` : "Has not connected yet"}</div>
                  </div>
                  <span className="spacer" />
                  <span className={`badge ${stale ? "s-ABSENT" : "s-PRESENT"}`}>{stale ? "Offline" : "Online"}</span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </>
  );
}
