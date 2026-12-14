import { NextRequest, NextResponse } from "next/server";
import { isOrderDayToday, getTehranDateKey } from "@/lib/time-window";
import { getMealPlan } from "@/lib/day-record";
import { sendSms } from "@/lib/sms";
export const runtime = "nodejs";
const RECIPIENTS = [
  { name: "آقای مراثی", phone: "09132099904" },
  { name: "خانم گنجوی", phone: "09134728044" },
  { name: "آقای فقیهی", phone: "09132685421" },
];
export async function GET(req: NextRequest) {
  if (process.env.VERCEL_ENV !== "production") {
    return NextResponse.json({ ok: true, skipped: "این پیامک فقط در Production اجرا می‌شود" });
  }
  if (req.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }
  if (!isOrderDayToday()) return NextResponse.json({ ok: true, skipped: "امروز روز سفارش نیست" });
  const meal = await getMealPlan(getTehranDateKey());
  const openMessage = [
    "🔔 سایت ثبت غذای روزانه بنیتاگلد باز شد. لطفاً تا ساعت ۱۱ تعداد پرس کامل و نصف را ثبت کنید.",
    meal?.name ? `🍲 غذای امروز: ${meal.name}` : "",
  ].filter(Boolean).join("\n");
  const results = await Promise.all(RECIPIENTS.map(async (r) => {
    const result = await sendSms({ to: r.phone, message: openMessage });
    return { name: r.name, ok: result.ok, error: result.error };
  }));
  return NextResponse.json({ ok: results.every((r) => r.ok), results });
}
