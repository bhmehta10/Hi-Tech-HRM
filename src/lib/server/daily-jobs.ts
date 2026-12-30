// Once-a-day jobs, called from the 15-minute scheduler tick. The day each last ran is stored
// on the company profile, so a restart never sends anything twice.
import { prisma } from "./db";
import { companyProfile } from "./company";
import { emailBackup } from "./backup";
import { sendMorningSummary } from "./notify";
import { runMonthlyReports } from "./attendance-report";
import { runOnboardingReminders } from "./onboarding";
import { REPORT_AT } from "../domain/attendance-report";

export const MORNING_SUMMARY_AT = "10:45";
export const BACKUP_AT = "01:00";

export async function runDailyJobs(today: string, nowTime: string) {
  const p = await companyProfile();
  if (nowTime >= MORNING_SUMMARY_AT && p.lastDigestOn !== today) {
    if (await sendMorningSummary(today)) await prisma.companyProfile.update({ where: { id: 1 }, data: { lastDigestOn: today } });
  }
  if (nowTime >= REPORT_AT) await runMonthlyReports(today);
  if (nowTime >= REPORT_AT) await runOnboardingReminders(today);
  if (nowTime >= BACKUP_AT) await emailBackup(today);
}
