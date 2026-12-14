import { NextRequest, NextResponse } from "next/server";
import {
  getIndividualOrderRecord,
  claimIndividualOrderReport,
  releaseIndividualOrderReport,
  archiveIndividualOrderDay,
} from "@/lib/individual-orders";
import { isOrderDayToday, getTehranDateKey, formatTehranTimestamp } from "@/lib/time-window";
import { getMealPlan } from "@/lib/day-record";
import { sendSms } from "@/lib/sms";

export const runtime = "nodejs";
export async function GET(req: NextRequest) {
  if (process.env.VERCEL_ENV !== "production") {
    return NextResponse.json({ ok: true, skipped: "گزارش نهایی فقط در Production اجرا می‌شود." });
  }
  if (req.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }
  if (!isOrderDayToday()) return NextResponse.json({ ok: true, skipped: "امروز روز سفارش نیست." });

  const targetPhone = process.env.MANAGER_SMS_PHONE?.replace(/\s+/g, "") ?? "";
  if (!/^09\\d{9}$/.test(targetPhone)) {
    return NextResponse.json({ ok: false, error: "شماره مدیر برای دریافت گزارش نهایی در تنظیمات سرور ثبت نشده یا نامعتبر است." }, { status: 503 });
  }

  const dateKey = getTehranDateKey();
  const meal = await getMealPlan(dateKey);
  if (!meal?.name?.trim()) {
    return NextResponse.json({ ok: true, skipped: "برای امروز غذایی ثبت نشده؛ گزارشی ارسال نشد." });
  }

  const before = await getIndividualOrderRecord(dateKey);
  if (before.archived || before.smsSent) {
    return NextResponse.json({ ok: true, skipped: "گزارش این روز قبلاً ارسال و بایگانی شده است." });
  }
  if (!(await claimIndividualOrderReport(dateKey))) {
    return NextResponse.json({ ok: true, skipped: "گزارش در حال ارسال است یا قبلاً نهایی شده است." });
  }

  try {
    const record = await getIndividualOrderRecord(dateKey);
    const orders = Object.values(record.orders);
    const full = orders.filter((order) => order.choice === "full").length;
    const half = orders.filter((order) => order.choice === "half").length;
    const none = orders.filter((order) => order.choice === "none").length;
    const equivalent = full + half / 2;
    const message = [
      "🍽️ گزارش نهایی برنامه غذایی بنیتاگلد",
      `📅 تاریخ: ${dateKey}`,
      `🍲 غذای روز: ${meal.name}`,
      "━━━━━━━━━━━━━━",
      `👥 تعداد افرادی که وضعیت خود را ثبت کرده‌اند: ${orders.length}`,
      `🥘 یک پرس کامل: ${full}`,
      `🥣 نصف پرس: ${half}`,
      `🚫 غذا نمی‌خواهند: ${none}`,
      `🍱 مجموع معادل پرس: ${equivalent.toLocaleString("fa-IR", { maximumFractionDigits: 1 })}`,
      "━━━━━━━━━━━━━━",
      `⏰ زمان ارسال گزارش: ${formatTehranTimestamp()}`,
    ].join("\n");

    const sms = await sendSms({ to: targetPhone, message });
    if (!sms.ok) {
      await releaseIndividualOrderReport(dateKey);
      console.error("Individual meal final report SMS failed:", sms.error);
      return NextResponse.json({ ok: false, error: sms.error ?? "ارسال پیامک ناموفق بود." }, { status: 502 });
    }
    const archived = await archiveIndividualOrderDay(dateKey);
    if (!archived) {
      console.error("Individual meal report sent but archive failed:", { dateKey });
      return NextResponse.json({ ok: true, sent: true, archived: false });
    }
    return NextResponse.json({ ok: true, sent: true, archived: true, totalOrders: orders.length, full, half, none });
  } catch (error) {
    await releaseIndividualOrderReport(dateKey).catch(() => {});
    console.error("Individual meal final report failed:", error);
    return NextResponse.json({ ok: false, error: "گزارش نهایی با خطا روبه‌رو شد." }, { status: 500 });
  }
}
