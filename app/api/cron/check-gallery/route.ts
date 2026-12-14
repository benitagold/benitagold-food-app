import { NextRequest, NextResponse } from "next/server";
import { getTodayRecord, getMealPlan } from "@/lib/day-record";
import { isOrderDayToday, getTehranDateKey } from "@/lib/time-window";
import { sendSms } from "@/lib/sms";
export const runtime = "nodejs";
const MARASI_PHONE = "09132099904";
export async function GET(req: NextRequest) {
  if (process.env.VERCEL_ENV !== "production") {
    return NextResponse.json({ ok: true, skipped: "این پیامک فقط در Production اجرا می‌شود" });
  }
  if (req.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }
  if (!isOrderDayToday()) return NextResponse.json({ ok: true, skipped: "امروز روز سفارش نیست" });
  const { record } = await getTodayRecord();
  if (record.gallery !== null) return NextResponse.json({ ok: true, skipped: "عدد گالری قبلاً ثبت شده" });
  const meal = await getMealPlan(getTehranDateKey());
  const message = [
    "⏰ سلام آقای مراثی جان! هنوز تعداد غذای گالری ثبت نشده؛ لطفاً تا ساعت ۱۱ ثبت کنید.",
    meal?.name ? `🍲 غذای امروز: ${meal.name}` : "",
  ].filter(Boolean).join("\n");
  const result = await sendSms({ to: MARASI_PHONE, message });
  if (!result.ok) return NextResponse.json({ ok: false, error: result.error ?? "خطای نامشخص" }, { status: 502 });
  return NextResponse.json({ ok: true, sent: true });
}
