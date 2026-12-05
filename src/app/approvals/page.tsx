import { revalidatePath } from "next/cache";
import { requireUser, type SessionUser } from "@/lib/server/auth";
import { prisma } from "@/lib/server/db";
import { reprocessFrom } from "@/lib/server/attendance-service";
import { creditCompOff } from "@/lib/server/leave-service";
import { visitTimeLabel } from "@/lib/domain/customer-visit";
import { BALANCE_TRACKED } from "@/lib/domain/leave-policy";
import { audit } from "@/lib/server/audit";
import { notifyDecision } from "@/lib/server/notify";
import { fmtDate, fmtDay } from "@/components/format";
import { CardHead, Empty, PageHead, Person } from "@/components/ui";

export const dynamic = "force-dynamic";

const FLAG_LABEL: Record<string, string> = { "over-limit": "Over the 2-day monthly limit", "short-notice": "Short notice" };
const HALF_LABEL: Record<string, string> = { FIRST: "first half", SECOND: "second half" };

/** The Director (admin) approves everyone; managers approve their direct reports (never themselves). */
function scopeFor(user: SessionUser) {
  return user.role === "ADMIN"
    ? { employeeId: { not: user.id } }
    : { employee: { managerId: user.id } };
}

export default async function ApprovalsPage() {
  const user = await requireUser(["ADMIN", "MANAGER"]);
  const scope = scopeFor(user);
  const [leaves, regs, claims, visits] = await Promise.all([
    prisma.leaveRequest.findMany({ where: { status: "PENDING", ...scope }, include: { employee: true, leaveType: true }, orderBy: { createdAt: "asc" } }),
    prisma.regularisation.findMany({ where: { status: "PENDING", ...scope }, include: { employee: true }, orderBy: { createdAt: "asc" } }),
    prisma.compOffClaim.findMany({ where: { status: "PENDING", ...scope }, include: { employee: true }, orderBy: { createdAt: "asc" } }),
    prisma.customerVisit.findMany({ where: { status: "PENDING", ...scope }, include: { employee: true }, orderBy: { createdAt: "asc" } }),
  ]);
  const waiting = leaves.length + regs.length + claims.length + visits.length;

  async function decideLeave(form: FormData) {
    "use server";
    const u = await requireUser(["ADMIN", "MANAGER"]);
    const id = Number(form.get("id"));
    const approve = form.get("decision") === "approve";
    const req = await prisma.leaveRequest.findFirst({ where: { id, status: "PENDING", ...scopeFor(u) }, include: { leaveType: true } });
    if (!req) return;
    await prisma.$transaction(async (tx) => {
      await tx.leaveRequest.update({
        where: { id }, data: { status: approve ? "APPROVED" : "REJECTED", approverId: u.id, decidedAt: new Date() },
      });
      if (approve && BALANCE_TRACKED.has(req.leaveType.code)) {
        await tx.leaveLedger.create({
          data: { employeeId: req.employeeId, leaveTypeId: req.leaveTypeId, days: req.days.neg(), reason: `Leave #${id}`, requestId: id },
        });
      }
    });
    await audit(u.id, approve ? "approve" : "reject", "LeaveRequest", id);
    await notifyDecision("leave", id, approve, u.name);
    if (approve) await reprocessFrom(fmtDate(req.fromDate));
    revalidatePath("/approvals");
  }

  async function decideReg(form: FormData) {
    "use server";
    const u = await requireUser(["ADMIN", "MANAGER"]);
    const id = Number(form.get("id"));
    const approve = form.get("decision") === "approve";
    const reg = await prisma.regularisation.findFirst({ where: { id, status: "PENDING", ...scopeFor(u) } });
    if (!reg) return;
    await prisma.regularisation.update({ where: { id }, data: { status: approve ? "APPROVED" : "REJECTED", approverId: u.id, decidedAt: new Date() } });
    await audit(u.id, approve ? "approve" : "reject", "Regularisation", id);
    await notifyDecision("punch", id, approve, u.name);
    if (approve) await reprocessFrom(fmtDate(reg.date));
    revalidatePath("/approvals");
  }

  async function decideCompOff(form: FormData) {
    "use server";
    const u = await requireUser(["ADMIN", "MANAGER"]);
    const id = Number(form.get("id"));
    const approve = form.get("decision") === "approve";
    const claim = await prisma.compOffClaim.findFirst({ where: { id, status: "PENDING", ...scopeFor(u) } });
    if (!claim) return;
    await prisma.compOffClaim.update({ where: { id }, data: { status: approve ? "APPROVED" : "REJECTED", approverId: u.id, decidedAt: new Date() } });
    if (approve) await creditCompOff(claim.employeeId, fmtDate(claim.date), Number(claim.days), id);
    await audit(u.id, approve ? "approve" : "reject", "CompOffClaim", id);
    await notifyDecision("compoff", id, approve, u.name);
    revalidatePath("/approvals");
  }

  async function decideVisit(form: FormData) {
    "use server";
    const u = await requireUser(["ADMIN", "MANAGER"]);
    const id = Number(form.get("id"));
    const approve = form.get("decision") === "approve";
    const visit = await prisma.customerVisit.findFirst({ where: { id, status: "PENDING", ...scopeFor(u) } });
    if (!visit) return;
    await prisma.customerVisit.update({ where: { id }, data: { status: approve ? "APPROVED" : "REJECTED", approverId: u.id, decidedAt: new Date() } });
    await audit(u.id, approve ? "approve" : "reject", "CustomerVisit", id);
    if (approve) await reprocessFrom(fmtDate(visit.date));
    revalidatePath("/approvals");
  }

  // One form per button so the decision never depends on which submitter the browser reports.
  const Buttons = ({ id, action }: { id: number; action: (f: FormData) => Promise<void> }) => (
    <div style={{ display: "flex", gap: 6, justifyContent: "flex-end" }}>
      <form action={action}>
        <input type="hidden" name="id" value={id} />
        <input type="hidden" name="decision" value="approve" />
        <button className="good small">Approve</button>
      </form>
      <form action={action}>
        <input type="hidden" name="id" value={id} />
        <input type="hidden" name="decision" value="reject" />
        <button className="danger small">Reject</button>
      </form>
    </div>
  );

  return (
    <>
      <PageHead title="Approvals" sub={waiting === 0 ? "You are all caught up." : `${waiting} request(s) waiting for you.`} />

      <div className="card flush table-wrap">
        <CardHead icon="calendar" title="Leave requests"><span className="badge plain">{leaves.length}</span></CardHead>
        <table>
          <thead><tr><th>Employee</th><th>Type</th><th>From</th><th>To</th><th>Days</th><th>Reason</th><th></th></tr></thead>
          <tbody>
            {leaves.map((l) => (
              <tr key={l.id}>
                <td><Person name={l.employee.name} sub={l.employee.code} /></td>
                <td>
                  {l.leaveType.name}{l.halfDay && <span className="muted"> ({HALF_LABEL[l.halfDay]})</span>}
                  {l.flags.map((f) => <div key={f}><span className="badge s-HALF_DAY">{FLAG_LABEL[f] ?? f}</span></div>)}
                </td><td>{fmtDay(l.fromDate)}</td><td>{fmtDay(l.toDate)}</td>
                <td>{String(l.days)}</td><td className="wrap">{l.reason}</td><td><Buttons id={l.id} action={decideLeave} /></td>
              </tr>
            ))}
          </tbody>
        </table>
        {leaves.length === 0 && <Empty icon="check">No leave requests waiting.</Empty>}
      </div>

      <div className="card flush table-wrap">
        <CardHead icon="clock" title="Punch corrections"><span className="badge plain">{regs.length}</span></CardHead>
        <table>
          <thead><tr><th>Employee</th><th>Date</th><th>In</th><th>Out</th><th>Reason</th><th></th></tr></thead>
          <tbody>
            {regs.map((r) => (
              <tr key={r.id}>
                <td><Person name={r.employee.name} sub={r.employee.code} /></td><td>{fmtDay(r.date)}</td><td>{r.inTime}</td><td>{r.outTime}</td>
                <td className="wrap">{r.reason}</td><td><Buttons id={r.id} action={decideReg} /></td>
              </tr>
            ))}
          </tbody>
        </table>
        {regs.length === 0 && <Empty icon="check">No punch corrections waiting.</Empty>}
      </div>

      <div className="card flush table-wrap">
        <CardHead icon="briefcase" title="Customer visits"><span className="badge plain">{visits.length}</span></CardHead>
        <table>
          <thead><tr><th>Employee</th><th>Date</th><th>Time</th><th>Customer</th><th>Purpose</th><th></th></tr></thead>
          <tbody>
            {visits.map((v) => (
              <tr key={v.id}>
                <td><Person name={v.employee.name} sub={v.employee.code} /></td><td>{fmtDay(v.date)}</td><td>{visitTimeLabel(v)}</td>
                <td>{v.customer}{v.place && <div className="muted">{v.place}</div>}</td>
                <td className="wrap">{v.purpose}</td><td><Buttons id={v.id} action={decideVisit} /></td>
              </tr>
            ))}
          </tbody>
        </table>
        {visits.length === 0 && <Empty icon="check">No customer visits waiting.</Empty>}
      </div>

      <div className="card flush table-wrap">
        <CardHead icon="sun" title="Comp-off claims"><span className="badge plain">{claims.length}</span></CardHead>
        <table>
          <thead><tr><th>Employee</th><th>Date worked</th><th>Days</th><th>Work done</th><th></th></tr></thead>
          <tbody>
            {claims.map((c) => (
              <tr key={c.id}>
                <td><Person name={c.employee.name} sub={c.employee.code} /></td><td>{fmtDay(c.date)}</td><td>{String(c.days)}</td>
                <td className="wrap">{c.reason}</td><td><Buttons id={c.id} action={decideCompOff} /></td>
              </tr>
            ))}
          </tbody>
        </table>
        {claims.length === 0 && <Empty icon="check">No comp-off claims waiting.</Empty>}
      </div>
    </>
  );
}
