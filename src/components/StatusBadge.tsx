const LABELS: Record<string, string> = {
  PRESENT: "Present", HALF_DAY: "Half day", ABSENT: "Absent", MISSED_PUNCH: "Missed punch",
  WEEKLY_OFF: "Weekly off", HOLIDAY: "Holiday", LEAVE: "On leave",
  AT_WORK: "At work", NOT_IN_YET: "Not in yet",
  PENDING: "Pending", APPROVED: "Approved", REJECTED: "Rejected", CANCELLED: "Cancelled",
};

/**
 * Today is still running: one punch means "at work" (not yet a missed punch), and no punch
 * means "not in yet" (not yet absent). Final statuses apply once the day is over.
 */
export const liveStatus = (status: string, isToday: boolean) =>
  !isToday ? status : status === "MISSED_PUNCH" ? "AT_WORK" : status === "ABSENT" ? "NOT_IN_YET" : status;

export const statusLabel = (status: string) => LABELS[status] ?? status;

/** Tile colour for a status, used on dashboards. */
export const statusTone = (status: string) =>
  status === "PRESENT" || status === "AT_WORK" ? "t-good"
    : status === "ABSENT" ? "t-bad"
      : status === "HALF_DAY" || status === "MISSED_PUNCH" ? "t-warn"
        : status === "LEAVE" || status === "HOLIDAY" ? "t-info" : "";

export function StatusBadge({ status, extra }: { status: string; extra?: string | null }) {
  return (
    <span className={`badge s-${status}`}>
      {statusLabel(status)}
      {extra ? ` (${extra})` : ""}
    </span>
  );
}
