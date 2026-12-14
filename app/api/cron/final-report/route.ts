import { NextRequest, NextResponse } from "next/server";
import { getTodayRecord, getMealPlan, markSmsSent, claimSmsSend, releaseSmsClaim } from "@/lib/day-record";
import { isOrderDayToday, formatTehranTimestamp } from "@/lib/time-window";
import { sendSms, buildMealReportMessage, buildPartialMealReportMessage } from "@/lib/sms";
export const runtime = "nodejs";
const TARGET_PHONE = "09131885395";
export async function GET(req: NextRequest) {
  if (req.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }
  if (!isOrderDayToday()) return NextResponse.json({ ok: true, skipped: "امروز روز سفارش نیست" });
  const { dateKey, record } = await getTodayRecord();
  if (record.smsSent) return NextResponse.json({ ok: true, skipped: "پیامک قبلاً ارسال شده" });
  if (!(await claimSmsSend(dateKey))) return NextResponse.json({ ok: true, skipped: "ارسال پیامک در حال انجام است" });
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
  await markSmsSent(dateKey);
  return NextResponse.json({ ok: true, sent: true, allComplete: complete });
}
