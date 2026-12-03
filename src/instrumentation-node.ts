// Started from instrumentation.ts in the Node.js runtime only (it uses pg_dump and email).
export function startScheduler() {
  void (async () => {
    const { processMonth, processRange } = await import("./lib/server/attendance-service");
    const { applyLeavePolicy } = await import("./lib/server/leave-service");
    const { addDays, todayIst, istTimeString } = await import("./lib/domain/time");
    const { runDailyJobs } = await import("./lib/server/daily-jobs");

    const tick = async () => {
      try {
        const today = todayIst();
        await processRange(addDays(today, -1), today);
        await applyLeavePolicy(today); // idempotent
        await runDailyJobs(today, istTimeString(new Date()));
      } catch (err) {
        console.error("[scheduler]", err);
      }
    };
    // On start-up, fill in the whole current month (catches up after downtime).
    setTimeout(() => processMonth(todayIst().slice(0, 7)).catch((e) => console.error("[scheduler]", e)).then(tick), 10_000);
    setInterval(tick, 15 * 60_000);
  })();
}
