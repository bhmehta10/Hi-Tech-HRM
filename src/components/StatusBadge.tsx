const LABELS: Record<string, string> = {
  PRESENT: "Present", HALF_DAY: "Half day", ABSENT: "Absent", MISSED_PUNCH: "Missed punch",
  WEEKLY_OFF: "Weekly off", HOLIDAY: "Holiday", LEAVE: "On leave",
  PENDING: "Pending", APPROVED: "Approved", REJECTED: "Rejected", CANCELLED: "Cancelled",
};

export const statusLabel = (status: string) => LABELS[status] ?? status;

/** Tile colour for a status, used on dashboards. */
export const statusTone = (status: string) =>
  status === "PRESENT" ? "t-good"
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
