import { NextRequest, NextResponse } from "next/server";
import {
  getTodayRecord,
  getMealPlan,
  archiveDayAfterReportSent,
  claimSmsSend,
  releaseSmsClaim,
} from "@/lib/day-record";
import { isOrderDayToday, formatTehranTimestamp } from "@/lib/time-window";
import { sendSms, buildMealReportMessage, buildPartialMealReportMessage } from "@/lib/sms";
export const runtime = "nodejs";
const TARGET_PHONE = "09131885395";
export async function GET(req: NextRequest) {
  if (process.env.VERCEL_ENV !== "production") {
    return NextResponse.json({ ok: true, skipped: "گزارش و بایگانی فقط در Production اجرا می‌شود" });
  }
  if (req.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }
  if (!isOrderDayToday()) return NextResponse.json({ ok: true, skipped: "امروز روز سفارش نیست" });
  const { dateKey, record } = await getTodayRecord();
  if (record.archived) return NextResponse.json({ ok: true, skipped: "گزارش این روز قبلاً بایگانی و قفل شده است" });
  if (record.smsSent) {
    const archived = await archiveDayAfterReportSent(dateKey, "recovered-after-report");
    return NextResponse.json({ ok: true, skipped: "پیامک قبلاً ارسال شده", archived });
  }
  if (!(await claimSmsSend(dateKey))) {
    const fresh = await getTodayRecord();
    if (fresh.record.smsSent) {
      const archived = await archiveDayAfterReportSent(dateKey, "recovered-after-report");
      return NextResponse.json({ ok: true, skipped: "پیامک قبلاً ارسال شده", archived });
    }
    return NextResponse.json({ ok: true, skipped: "ارسال پیامک در حال انجام است" });
  }
  const [meal] = await Promise.all([getMealPlan(dateKey)]);
  const timestampFa = formatTehranTimestamp();
  const complete = record.gallery !== null && record.office !== null && record.marketing !== null;
  const message = complete
    ? buildMealReportMessage({ galleryCount: record.gallery!, officeCount: record.office!,
        marketingCount: record.marketing!, timestampFa, mealName: meal?.name })
    : buildPartialMealReportMessage({ galleryCount: record.gallery, officeCount: record.office,
        marketingCount: record.marketing, timestampFa, mealName: meal?.name });
  const result = await sendSms({ to: TARGET_PHONE, message });
  if (!result.ok) {
    await releaseSmsClaim(dateKey);
    console.error("Final report SMS failed:", result.error);
    return NextResponse.json({ ok: false, error: result.error }, { status: 502 });
  }
  const archived = await archiveDayAfterReportSent(dateKey, "final-report");
  if (!archived) {
    console.error("Final report SMS sent but archive failed:", { dateKey });
    return NextResponse.json({ ok: true, sent: true, allComplete: complete, archived: false });
  }
  return NextResponse.json({ ok: true, sent: true, allComplete: complete, archived: true });
}
