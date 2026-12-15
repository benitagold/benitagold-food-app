import { NextRequest, NextResponse } from "next/server";
import { getOrderWindowStatus, getOrderTargetDateKey, formatTehranTimestamp } from "@/lib/time-window";
import { getMealPlan } from "@/lib/day-record";
import { saveIndividualOrder, type OrderChoice } from "@/lib/individual-orders";
import { getEmployeeSession } from "@/lib/auth-session";
import { getEmployeeByPhone } from "@/lib/employee-auth";
import { sendSms } from "@/lib/sms";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  if (process.env.VERCEL_ENV !== "production" && process.env.PREVIEW_REDIS_READY !== "true") {
    return NextResponse.json({ ok: false, error: "نسخه آزمایشی هنوز به پایگاه داده مستقل متصل نشده است." }, { status: 503 });
  }
  const session = getEmployeeSession(req);
  if (!session) return NextResponse.json({ ok: false, error: "برای ثبت سفارش ابتدا وارد حساب پرسنلی خود شوید." }, { status: 401 });

  const employee = await getEmployeeByPhone(session.phone);
  if (!employee || (employee.sessionVersion ?? 1) !== session.sessionVersion) {
    return NextResponse.json({ ok: false, error: "حساب پرسنلی شما غیرفعال شده است؛ با مدیر سامانه تماس بگیرید." }, { status: 403 });
  }

  let body: { choice?: unknown };
  try { body = await req.json(); }
  catch { return NextResponse.json({ ok: false, error: "اطلاعات ارسالی معتبر نیست." }, { status: 400 }); }
  const choice = body.choice;
  if (choice !== "full" && choice !== "half" && choice !== "none") {
    return NextResponse.json({ ok: false, error: "نوع سفارش را انتخاب کنید." }, { status: 400 });
  }

  const windowStatus = getOrderWindowStatus();
  if (!windowStatus.isOpen) return NextResponse.json({ ok: false, error: windowStatus.message }, { status: 403 });

  const dateKey = getOrderTargetDateKey();
  const meal = await getMealPlan(dateKey);
  if (!meal?.name?.trim()) return NextResponse.json({ ok: false, error: "هنوز غذای این روز توسط مدیر ثبت نشده است." }, { status: 409 });

  try {
    const result = await saveIndividualOrder(dateKey, {
      name: employee.name,
      phone: employee.phone,
      employeeId: employee.id,
      choice: choice as OrderChoice,
    });
    if (result === "locked") {
      return NextResponse.json({ ok: false, error: "مهلت ثبت سفارش تمام شده یا گزارش نهایی در حال ارسال است." }, { status: 409 });
    }
    if (result === "unchanged") {
      return NextResponse.json({ ok: true, saved: true, unchanged: true, smsSent: false, dateKey, choice });
    }

    const managerPhone = process.env.MANAGER_SMS_PHONE?.replace(/\s+/g, "") ?? "";
    if (!/^09\d{9}$/.test(managerPhone)) {
      console.error("Employee order saved but MANAGER_SMS_PHONE is missing or invalid.");
      return NextResponse.json({
        ok: true, saved: true, smsSent: false, dateKey, choice,
        warning: "سفارش ذخیره شد، اما شماره مدیر برای پیامک تأیید در تنظیمات سرور معتبر نیست.",
      });
    }

    const choiceLabel = choice === "full" ? "یک پرس کامل" : choice === "half" ? "نصف پرس" : "بدون غذا";
    const message = [
      "🔔 تغییر سفارش غذای کارکنان بنیتاگلد",
      `👤 کارمند: ${employee.name}`,
      `📱 شماره: ${employee.phone}`,
      `🍲 غذا: ${meal.name}`,
      `🥘 انتخاب جدید: ${choiceLabel}`,
      `📅 تاریخ سفارش: ${dateKey}`,
      `⏰ زمان تغییر: ${formatTehranTimestamp()}`,
    ].join("\n");

    const sms = await sendSms({ to: managerPhone, message });
    if (sms.ok && sms.simulated === true) {
      return NextResponse.json({
        ok: true, saved: true, smsSent: false, smsSimulated: true, dateKey, choice,
        warning: "پیامک در Preview شبیه‌سازی شد؛ هیچ پیامک واقعی ارسال نشده است.",
      });
    }
    if (!sms.ok) {
      console.error("Employee order saved but manager confirmation SMS failed:", sms.error);
      return NextResponse.json({
        ok: true, saved: true, smsSent: false, dateKey, choice,
        warning: "سفارش ذخیره شد، اما پیامک تأیید به مدیر ارسال نشد. تنظیمات یا اعتبار درگاه پیامک را بررسی کنید.",
      });
    }
    return NextResponse.json({ ok: true, saved: true, smsSent: true, dateKey, choice });
  } catch (error) {
    console.error("Individual meal order could not be saved:", error);
    return NextResponse.json({ ok: false, error: "ذخیره سفارش موقتاً انجام نشد؛ دوباره تلاش کنید." }, { status: 503 });
  }
}
