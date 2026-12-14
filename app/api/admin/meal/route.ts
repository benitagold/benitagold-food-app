import { NextRequest, NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import {
  saveMealPlan,
  claimMealConfirmation,
  getMealConfirmationState,
  markMealConfirmationSent,
  markMealConfirmationUnchanged,
  markMealConfirmationSuppressed,
  releaseMealConfirmationClaim,
} from "@/lib/day-record";
import { getManagerWindowStatus, getNextTehranDateKey } from "@/lib/time-window";
import { sendSms } from "@/lib/sms";
import {
  clearManagerLoginFailures,
  isManagerLoginBlocked,
  registerManagerLoginFailure,
} from "@/lib/rate-limit";

export const runtime = "nodejs";

function safeEqual(a: string, b: string) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

function clientIp(req: NextRequest) {
  return req.headers.get("x-real-ip")?.trim()
    || req.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim()
    || "unknown";
}

function formatMealDate(dateKey: string) {
  // UTC 08:30 is noon in Tehran (UTC+03:30); formatting is still explicitly
  // pinned to Asia/Tehran so the display does not depend on the Vercel region.
  const date = new Date(`${dateKey}T08:30:00.000Z`);
  return new Intl.DateTimeFormat("fa-IR", {
    timeZone: "Asia/Tehran",
    dateStyle: "full",
  }).format(date);
}

function getManagerPhone(): string | null {
  const phone = process.env.MANAGER_SMS_PHONE?.replace(/\s+/g, "");
  return phone && /^09\d{9}$/.test(phone) ? phone : null;
}

export async function POST(req: NextRequest) {
  // Preview is enabled only after its own Redis store has been connected.
  // Do not let a Preview build touch Production data through shared integration vars.
  if (process.env.VERCEL_ENV !== "production" && process.env.PREVIEW_REDIS_READY !== "true") {
    return NextResponse.json(
      { ok: false, error: "ثبت غذای مدیر فقط در نسخه اصلی سامانه فعال است." },
      { status: 403 }
    );
  }

  const ip = clientIp(req);
  let blocked: boolean;
  try {
    blocked = await isManagerLoginBlocked(ip);
  } catch (error) {
    console.error("Could not check manager login rate limit:", error);
    return NextResponse.json(
      { ok: false, error: "سرویس امنیتی موقتاً در دسترس نیست. دوباره تلاش کنید." },
      { status: 503 }
    );
  }

  if (blocked) {
    return NextResponse.json(
      { ok: false, error: "تعداد تلاش‌ها زیاد است. کمی بعد دوباره امتحان کنید." },
      { status: 429 }
    );
  }

  let body: {
    password?: unknown;
    mealName?: unknown;
    idempotencyKey?: unknown;
  };

  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { ok: false, error: "بدنه درخواست نامعتبر است." },
      { status: 400 }
    );
  }

  const password = typeof body.password === "string" ? body.password : "";
  const mealName = typeof body.mealName === "string" ? body.mealName.trim() : "";
  const idempotencyKey =
    typeof body.idempotencyKey === "string" ? body.idempotencyKey : "";

  const expected = process.env.MANAGER_PASSWORD;
  if (!expected) {
    return NextResponse.json(
      { ok: false, error: "رمز مدیر روی سرور پیکربندی نشده است." },
      { status: 503 }
    );
  }

  if (!safeEqual(password, expected)) {
    try {
      await registerManagerLoginFailure(ip);
    } catch (error) {
      console.error("Could not register manager login failure:", error);
      return NextResponse.json(
        { ok: false, error: "سرویس امنیتی موقتاً در دسترس نیست. دوباره تلاش کنید." },
        { status: 503 }
      );
    }
    return NextResponse.json(
      { ok: false, error: "رمز مدیر اشتباه است." },
      { status: 401 }
    );
  }

  try {
    await clearManagerLoginFailures(ip);
  } catch (error) {
    console.error("Could not clear manager login failures:", error);
    return NextResponse.json(
      { ok: false, error: "بررسی امنیتی انجام نشد. لطفاً دوباره تلاش کنید." },
      { status: 503 }
    );
  }

  const windowStatus = getManagerWindowStatus();
  if (!windowStatus.isOpen) {
    return NextResponse.json(
      { ok: false, error: windowStatus.message },
      { status: 403 }
    );
  }

  if (!mealName || mealName.length > 100) {
    return NextResponse.json(
      { ok: false, error: "نام غذا باید بین ۱ تا ۱۰۰ نویسه باشد." },
      { status: 400 }
    );
  }

  if (!/^[a-zA-Z0-9-]{8,100}$/.test(idempotencyKey)) {
    return NextResponse.json(
      { ok: false, error: "شناسه ثبت نامعتبر است. صفحه را تازه‌سازی و دوباره تلاش کنید." },
      { status: 400 }
    );
  }

  const managerPhone = getManagerPhone();
  const isProduction = process.env.VERCEL_ENV === "production";
  if (isProduction && !managerPhone) {
    return NextResponse.json(
      {
        ok: false,
        error: "شماره مدیر برای پیامک تأیید در تنظیمات Production Vercel ثبت نشده یا قالب آن نامعتبر است.",
      },
      { status: 503 }
    );
  }

  const targetDate = getNextTehranDateKey();

  let claimed = false;
  try {
    claimed = await claimMealConfirmation(targetDate, idempotencyKey);
  } catch (error) {
    console.error("Could not claim manager meal confirmation:", error);
    return NextResponse.json(
      { ok: false, error: "اتصال به پایگاه داده برقرار نشد. دوباره تلاش کنید." },
      { status: 503 }
    );
  }

  if (!claimed) {
    let state: "pending" | "sent" | "unchanged" | "suppressed" | null;
    try {
      state = await getMealConfirmationState(targetDate, idempotencyKey);
    } catch (error) {
      console.error("Could not read manager meal confirmation state:", error);
      return NextResponse.json(
        { ok: false, error: "وضعیت ثبت قبلی قابل بررسی نیست. چند لحظه بعد دوباره تلاش کنید." },
        { status: 503 }
      );
    }

    if (state === "sent") {
      return NextResponse.json({
        ok: true,
        saved: true,
        smsSent: true,
        duplicateRequest: true,
        targetDate,
        mealName,
      });
    }
    if (state === "unchanged") {
      return NextResponse.json({
        ok: true,
        saved: true,
        smsSent: false,
        noChange: true,
        duplicateRequest: true,
        targetDate,
        mealName,
      });
    }
    if (state === "suppressed") {
      return NextResponse.json({
        ok: true,
        saved: true,
        smsSent: false,
        smsSuppressed: true,
        duplicateRequest: true,
        targetDate,
        mealName,
        warning: "پیامک در نسخه آزمایشی عمداً غیرفعال است.",
      });
    }
    return NextResponse.json(
      {
        ok: false,
        error: "این درخواست در حال پردازش است؛ چند لحظه بعد وضعیت را بررسی کنید.",
      },
      { status: 409 }
    );
  }

  try {
    const changed = await saveMealPlan(targetDate, mealName);
    if (!changed) {
      await markMealConfirmationUnchanged(targetDate, idempotencyKey);
      return NextResponse.json({
        ok: true,
        saved: true,
        smsSent: false,
        noChange: true,
        targetDate,
        mealName,
      });
    }

    if (!isProduction) {
      await markMealConfirmationSuppressed(targetDate, idempotencyKey);
      return NextResponse.json({
        ok: true,
        saved: true,
        smsSent: false,
        smsSuppressed: true,
        targetDate,
        mealName,
        warning: "غذا در پایگاه داده آزمایشی ثبت شد؛ ارسال پیامک در Preview عمداً غیرفعال است.",
      });
    }

    if (!managerPhone) {
      await releaseMealConfirmationClaim(targetDate, idempotencyKey);
      return NextResponse.json(
        { ok: false, saved: true, smsSent: false, error: "شماره مدیر در محیط Production پیکربندی نشده است." },
        { status: 503 }
      );
    }

    const message = [
      "✅ غذای فردا در برنامه غذایی بنیتاگلد ثبت شد.",
      `🍲 نام غذا: ${mealName}`,
      `📅 مربوط به: ${formatMealDate(targetDate)}`,
      "برای ویرایش غذا وارد پنل مدیر شوید:",
      `${process.env.APP_BASE_URL?.replace(/\/$/, "") ?? "https://benitagold-food-app.vercel.app"}/admin`,
    ].join("\n");

    const sms = await sendSms({ to: managerPhone, message });

    if (!sms.ok) {
      await releaseMealConfirmationClaim(targetDate, idempotencyKey);
      console.error("Manager meal confirmation SMS failed:", sms.error);
      return NextResponse.json({
        ok: true,
        saved: true,
        smsSent: false,
        warning: `غذا ذخیره شد، اما پیامک تأیید ارسال نشد: ${sms.error ?? "خطای نامشخص"}`,
        targetDate,
        mealName,
      });
    }

    await markMealConfirmationSent(targetDate, idempotencyKey);

    return NextResponse.json({
      ok: true,
      saved: true,
      smsSent: true,
      targetDate,
      mealName,
    });
  } catch (error) {
    await releaseMealConfirmationClaim(targetDate, idempotencyKey).catch((releaseError) => {
      console.error("Could not release meal confirmation claim:", releaseError);
    });
    console.error("Manager meal save failed:", error);
    return NextResponse.json(
      { ok: false, error: "ذخیره غذا یا ارسال پیامک با خطا روبه‌رو شد. وضعیت را بررسی و دوباره تلاش کنید." },
      { status: 500 }
    );
  }
}
