import Link from "next/link";
import { policyBlocks, type EntryState } from "@/lib/domain/onboarding";
import type { UploadProblem } from "@/lib/server/onboarding";
import { Icon } from "./Icon";

const STATE: Record<EntryState, { label: string; tone: string }> = {
  todo: { label: "To do", tone: "s-PENDING" }, again: { label: "Send again", tone: "s-ABSENT" },
  checking: { label: "Waiting for HR to check", tone: "s-LEAVE" }, expired: { label: "Out of date", tone: "s-ABSENT" },
  expiring: { label: "Runs out soon", tone: "s-PENDING" }, done: { label: "Done", tone: "s-PRESENT" }, waived: { label: "Not needed", tone: "" },
};

export function StateBadge({ state, overdue, forHr }: { state: EntryState; overdue?: boolean; forHr?: boolean }) {
  const s = STATE[state];
  if (overdue) return <span className="badge s-ABSENT">{state === "expired" ? "Out of date" : "Late"}</span>;
  return <span className={`badge ${s.tone}`}>{forHr && state === "checking" ? "To check" : s.label}</span>;
}

export function Progress({ done, total }: { done: number; total: number }) {
  const pct = total ? Math.round((done / total) * 100) : 100;
  return (
    <div className="progress" role="progressbar" aria-valuenow={done} aria-valuemin={0} aria-valuemax={total} aria-label="Finished">
      <span style={{ width: `${pct}%` }} />
    </div>
  );
}

export function Files({ files }: { files: { id: number; name: string }[] }) {
  if (files.length === 0) return null;
  return (
    <div className="chips file-chips">
      {files.map((f) => <a key={f.id} href={`/api/files/${f.id}`} target="_blank" rel="noreferrer" className="badge plain"><Icon name="file" />{f.name}</a>)}
    </div>
  );
}

export function PolicyText({ body }: { body: string }) {
  return (
    <div className="policy-text">
      {policyBlocks(body).map((b, i) =>
        b.kind === "heading" ? <h3 key={i}>{b.text}</h3>
          : b.kind === "list" ? <ul key={i}>{b.items.map((t, j) => <li key={j}>{t}</li>)}</ul>
            : <p key={i}>{b.text}</p>)}
    </div>
  );
}

const TABS = [["", "People"], ["/checklist", "Checklist"], ["/policies", "Policies"]] as const;
export function OnboardingTabs({ at }: { at: "" | "/checklist" | "/policies" }) {
  return (
    <div className="chips tabs">
      {TABS.map(([p, label]) => <Link key={p} href={`/admin/onboarding${p}`} className={`btn small ${p === at ? "" : "secondary"}`} aria-current={p === at ? "page" : undefined}>{label}</Link>)}
    </div>
  );
}

export const UPLOAD_PROBLEM: Record<UploadProblem, string> = {
  "no-file": "Please choose a photo or PDF first.",
  "too-many": "Please send up to 4 files at a time.",
  "too-big": "That is over 8 MB. Choose a smaller file, or take a photo of it instead.",
  "bad-type": "Only photos (JPG or PNG) and PDF files can be uploaded.",
  expiry: "Please give the date it is valid until. It can't be in the past.",
  "not-allowed": "That document can't be changed now. Ask HR if it needs correcting.",
};

/** Department tick boxes shared by checklist lines and policies. */
export function AudienceFields({ everyone, departmentIds, departments }: { everyone: boolean; departmentIds: number[]; departments: { id: number; name: string }[] }) {
  return (
    <div className="full">
      <div className="field-title">Who it is for</div>
      <div className="checks">
        <label><input type="radio" name="everyone" value="yes" defaultChecked={everyone} />Everyone</label>
        <label><input type="radio" name="everyone" value="no" defaultChecked={!everyone} />Only these departments:</label>
        {departments.map((d) => <label key={d.id}><input type="checkbox" name="departments" value={d.id} defaultChecked={departmentIds.includes(d.id)} />{d.name}</label>)}
      </div>
    </div>
  );
}

export const audienceLabel = (a: { everyone: boolean; departments: { name: string }[] }) =>
  a.everyone ? "Everyone" : a.departments.map((d) => d.name).join(", ");
