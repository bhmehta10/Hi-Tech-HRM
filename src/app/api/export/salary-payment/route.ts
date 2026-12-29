import { currentUser } from "@/lib/server/auth";
import { prisma } from "@/lib/server/db";
import { audit } from "@/lib/server/audit";
import { monthPayments, testPayment } from "@/lib/server/tally-payment-service";
import { tallyPaymentXml } from "@/lib/domain/tally-payment";
import { fmtMonth, isMonth } from "@/components/format";

export const dynamic = "force-dynamic";

const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) && new Date(s).toISOString().startsWith(s);

/** Salary payment entries for Tally, or a Rs 1 trial for one person. POST, because the download is remembered. */
export async function POST(req: Request) {
  const user = await currentUser();
  if (user?.role !== "ADMIN" || user.mustChangePassword) return new Response("Forbidden", { status: 403 });
  const form = await req.formData();
  const month = String(form.get("month"));
  if (!isMonth(month)) return new Response("month=YYYY-MM required", { status: 400 });
  // A relative address, because behind the web server the app doesn't know its public name.
  const back = (msg: string) => new Response(null, { status: 303, headers: { Location: `/admin/payroll/payment?month=${month}&msg=${msg}` } });
  const date = String(form.get("date"));
  if (!isDate(date)) return back("date");
  const file = (name: string, xml: string) => new Response(xml, {
    headers: { "Content-Type": "application/xml; charset=utf-8", "Content-Disposition": `attachment; filename="${name}"`, "Cache-Control": "no-store" },
  });

  const testFor = form.get("test");
  if (testFor !== null) {
    const t = await testPayment(Number(testFor) || 0);
    if (!t) return back("who");
    if (t.check.errors.length) return back("fix-test");
    await audit(user.id, "export", "TallyPaymentTest", t.payments[0].code, { date });
    return file(`tally-TEST-payment-${date}.xml`, tallyPaymentXml({
      batch: `test-${date}`, date, narration: "TEST from HRM, not salary", payments: t.payments, settings: t.settings,
    }));
  }

  const { run, settings, check } = await monthPayments(month);
  if (!run?.publishedAt) return back("notready");
  if (check.errors.length || check.payable.length === 0) return back("fix");
  // Only one request can be the first download; any later one must confirm.
  const again = form.get("again") === "on";
  const claimed = await prisma.payrollRun.updateMany({
    where: { id: run.id, publishedAt: { not: null }, ...(again ? {} : { paymentFileAt: null }) },
    data: { paymentFileAt: new Date(), paymentFileBy: user.id },
  });
  if (claimed.count === 0) return back("again");
  await audit(user.id, "export", "TallyPayment", month, {
    people: check.payable.length, total: check.payable.reduce((n, p) => n + p.amount, 0), date, again,
  });
  return file(`tally-salary-payment-${month}.xml`, tallyPaymentXml({
    batch: month, date, narration: `Salary for ${fmtMonth(month)}`, payments: check.payable, settings,
  }));
}
