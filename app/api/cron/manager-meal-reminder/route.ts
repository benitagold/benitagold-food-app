import { NextRequest, NextResponse } from "next/server";
import { claimManagerMealReminder, getMealPlan } from "@/lib/day-record";
import { getManagerWindowStatus, getNextTehranDateKey, getTehranClock } from "@/lib/time-window";
import { sendSms } from "@/lib/sms";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function isAuthorized(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  return Boolean(secret) && req.headers.get("authorization") === `Bearer ${secret}`;
}

/**
 * Portable replacement for the Vercel-only Schedule handler.
 * The Docker cron runner calls this endpoint every minute. A stable 15-minute
 * execution key guarantees at most one reminder in each Tehran time slot.
 */
export async function GET(req: NextRequest) {
  if (process.env.VERCEL_ENV !== "production") {
    return NextResponse.json({ ok: true, skipped: "یادآوری مدیر فقط در محیط عملیاتی اجرا می‌شود." });
  }
  if (!isAuthorized(req)) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }

  const now = new Date();
  const clock = getTehranClock(now);
  const windowStatus = getManagerWindowStatus(now);
  if (!windowStatus.isOpen || clock.hour < 18 || clock.hour > 23) {
    return NextResponse.json({ ok: true, skipped: "خارج از بازه یادآوری ثبت غذای فردا." });
  }

  const targetDate = getNextTehranDateKey(now);
  const existingMeal = await getMealPlan(targetDate);
  if (existingMeal?.name?.trim()) {
    return NextResponse.json({ ok: true, skipped: "غذای فردا قبلاً ثبت شده است.", targetDate });
  }

  const quarter = Math.floor(clock.minute / 15);
  const executionId = `${targetDate}-${String(clock.hour).padStart(2, "0")}-${quarter}`;
  const claimed = await claimManagerMealReminder(targetDate, executionId);
  if (!claimed) {
    return NextResponse.json({ ok: true, skipped: "یادآوری این بازه قبلاً پردازش شده است.", targetDate });
  }

  // Recheck after claiming to avoid a reminder racing with the manager's save.
  const mealAfterClaim = await getMealPlan(targetDate);
  if (mealAfterClaim?.name?.trim()) {
    return NextResponse.json({ ok: true, skipped: "غذا هم‌زمان ثبت شد؛ یادآوری ارسال نشد.", targetDate });
  }

  const phone = process.env.MANAGER_SMS_PHONE?.replace(/\s+/g, "") ?? "";
  if (!/^09\d{9}$/.test(phone)) {
    return NextResponse.json({ ok: false, error: "شماره مدیر در تنظیمات سرور معتبر نیست." }, { status: 503 });
  }

  const message = [
    "⏰ یادآوری ثبت غذای فردا — بنیتاگلد",
    "هنوز غذای فردا در سامانه ثبت نشده است.",
    "لطفاً تا پایان امشب (ساعت ۲۴ به وقت تهران) نام غذا را ثبت کنید.",
    "پنل مدیر:",
    `${process.env.APP_BASE_URL?.replace(/\/$/, "") ?? "https://benitagold-food-app.vercel.app"}/admin`,
  ].join("\n");

  const result = await sendSms({ to: phone, message });
  if (!result.ok) {
    console.error("Manager meal reminder SMS failed:", { targetDate, executionId, error: result.error });
    return NextResponse.json({ ok: false, error: result.error ?? "ارسال پیامک یادآوری ناموفق بود." }, { status: 502 });
  }

  return NextResponse.json({ ok: true, sent: true, targetDate, executionId });
}
