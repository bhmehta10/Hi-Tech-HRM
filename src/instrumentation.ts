// Background schedule inside the app process (no separate cron needed for one small company):
// on start-up process the current month, then every 15 minutes
// re-process today and yesterday and apply the leave policy (credits, year end, comp-off expiry).
// Daily jobs ride the same tick: the morning attendance email (from 10:45 IST, after the latest
// flexi start) and the emailed database backup (from 1 AM IST), each once a day.
export async function register() {
  // The literal check lets Next.js leave the Node-only code out of the edge build.
  if (process.env.NEXT_RUNTIME === "nodejs" && process.env.DISABLE_SCHEDULER !== "true") {
    const { startScheduler } = await import("./instrumentation-node");
    startScheduler();
  }
}
