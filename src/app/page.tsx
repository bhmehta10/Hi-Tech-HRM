import Link from "next/link";
import { requireUser } from "@/lib/server/auth";
import { prisma } from "@/lib/server/db";
import { leaveBalances } from "@/lib/server/leave-service";
import { dateOnly, todayIst } from "@/lib/domain/time";
import { liveStatus, statusLabel, statusTone } from "@/components/StatusBadge";
import { fmtDay, fmtHours, fmtLong, fmtMonth, fmtStamp, fmtTime } from "@/components/format";
import { Alert, CardHead, PageHead, Person } from "@/components/ui";
import { minutesLate } from "@/lib/domain/late";
import { PhonePunch } from "@/components/PhonePunch";
import { todaysPhonePunches } from "@/lib/server/location-punch";
import { istDateTime } from "@/lib/domain/time";
import { reportBanner } from "@/lib/server/attendance-report";
import { checklistOf, isOpenToStaff, onboardingDates } from "@/lib/server/onboarding";
import { InstallApp } from "@/components/InstallApp";

const ORDER: Record<string, number> = { NOT_IN_YET: 0, AT_WORK: 1, PRESENT: 2, HALF_DAY: 3, LEAVE: 4, WEEKLY_OFF: 5, HOLIDAY: 6 };

export const dynamic = "force-dynamic";

export default async function Home({ searchParams }: { searchParams: Promise<{ who?: string }> }) {
  const user = await requireUser();
  const { who } = await searchParams;
  const today = todayIst();
  const [mine, balances, me] = await Promise.all([
    prisma.attendanceDay.findUnique({ where: { employeeId_date: { employeeId: user.id, date: dateOnly(today) } } }),
    leaveBalances(user.id),
    prisma.employee.findUnique({ where: { id: user.id }, select: { locationPunch: true } }),
  ]);
  // Warehouse staff punch from their phone at the work site.
  const phonePunches = me?.locationPunch ? await todaysPhonePunches(user.id, istDateTime(today, "00:00")) : null;

  let team: { status: string; _count: number }[] = [];
  let people: { id: number; name: string; status: string; firstIn: Date | null; late: number }[] = [];
  let pending = 0;
  let devices: { serial: string; name: string | null; lastSeenAt: Date | null }[] = [];
  if (user.role !== "EMPLOYEE") {
    // People who never punch (not on the fingerprint machine or phone punch, such as the Director) are left out.
    const rows = await prisma.attendanceDay.findMany({
      where: { date: dateOnly(today), employee: { active: true, OR: [{ deviceUserId: { not: null } }, { locationPunch: true }], ...(user.role === "ADMIN" ? {} : { managerId: user.id }) } },
      include: { employee: { include: { shift: true } } },
    });
    // Today is still running, so show "At work" / "Not in yet" instead of missed punch / absent.
    people = rows
      .map((r) => ({ id: r.employeeId, name: r.employee.name, status: liveStatus(r.status, true), firstIn: r.firstIn, late: minutesLate(today, r.firstIn, r.employee.shift) }))
      .sort((a, b) => (ORDER[a.status] ?? 9) - (ORDER[b.status] ?? 9) || b.late - a.late || a.name.localeCompare(b.name));
    const merged = new Map<string, number>();
    for (const p of people) merged.set(p.status, (merged.get(p.status) ?? 0) + 1);
    team = [...merged].map(([status, n]) => ({ status, _count: n })).sort((a, b) => (ORDER[a.status] ?? 9) - (ORDER[b.status] ?? 9));
    const lateCount = people.filter((p) => p.late > 0).length;
    // "Came late" sits right after "Not in yet" (it overlaps "At work", which is fine: it is a flag, not a status).
    if (lateCount) team.splice(team[0]?.status === "NOT_IN_YET" ? 1 : 0, 0, { status: "LATE", _count: lateCount });
    const approverScope = user.role === "ADMIN" ? {} : { employee: { managerId: user.id } };
    pending =
      (await prisma.leaveRequest.count({ where: { status: "PENDING", ...approverScope } })) +
      (await prisma.regularisation.count({ where: { status: "PENDING", ...approverScope } }));
    if (user.role === "ADMIN") devices = await prisma.device.findMany({ orderBy: { serial: "asc" } });
  }

  const report = await reportBanner(user.id, today);
  const onboarding = isOpenToStaff(await onboardingDates()) ? await checklistOf(user.id) : null;
  const toCheck = user.role === "ADMIN" ? await prisma.employeeItem.count({ where: { status: "PENDING", employee: { active: true, noChecklist: false }, item: { active: true } } }) : 0;
  const hour = Number(new Date().toLocaleString("en-GB", { hour: "2-digit", hour12: false, timeZone: "Asia/Kolkata" }));
  const greeting = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  // A used-up probation balance means nothing to confirmed staff, so it is left off.
  const shown = balances.filter((b) => b.annualQuota.gt(0) && !(b.code === "PROB" && b.balance === 0));

  return (
    <>
      <PageHead title={`${greeting}, ${user.name.split(" ")[0]}`} sub={fmtLong(today)} />
      <InstallApp />
      {report && (
        <Alert kind={report.open ? "warn" : "info"}>
          Please check your {fmtMonth(report.month)} attendance by {fmtDay(report.deadline)}
          {report.open ? `: ${report.open} day${report.open === 1 ? "" : "s"} to look at` : ""}. <Link href={`/attendance/report?month=${report.month}`}>Open my report</Link>
        </Alert>
      )}

      {onboarding && onboarding.mine > 0 && (
        <Alert kind={onboarding.overdue ? "warn" : "info"}>
          {onboarding.mine} thing{onboarding.mine === 1 ? "" : "s"} to finish: papers to upload or policies to sign. <Link href="/documents">Open my list</Link>
        </Alert>
      )}
      {toCheck > 0 && <Alert kind="info">{toCheck} uploaded document{toCheck === 1 ? "" : "s"} to check. <Link href="/admin/onboarding">Open Onboarding</Link></Alert>}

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
              <>
                <div className="grid">
                  {team.map((t) => (
                    <Link key={t.status} href={who === t.status ? "/#today" : `/?who=${t.status}#today`} scroll={false}
                      className={`tile tile-link ${t.status === "LATE" ? "t-warn" : statusTone(t.status)} ${who === t.status ? "selected" : ""}`} aria-pressed={who === t.status}>
                      <div className="stat">{t._count}</div><div className="label">{t.status === "LATE" ? "Came late" : statusLabel(t.status)}</div>
                    </Link>
                  ))}
                </div>
                <div className="list today-list" id="today">
                  {people.filter((p) => !who || (who === "LATE" ? p.late > 0 : p.status === who)).map((p) => (
                    <div key={p.id}>
                      <Person name={p.name} sub={p.firstIn ? `In at ${fmtTime(p.firstIn)}${p.late ? `, ${p.late < 60 ? `${p.late} min` : fmtHours(p.late)} late` : ""}` : undefined} />
                      <span className="spacer" />
                      <Link href={`/attendance?emp=${p.id}`} className={`badge s-${p.status}`}>{statusLabel(p.status)}</Link>
                    </div>
                  ))}
                </div>
                {who && <Link href="/#today" scroll={false} className="muted" style={{ display: "inline-block", marginTop: 8, fontSize: 13 }}>Show everyone</Link>}
              </>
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
