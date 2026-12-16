import { createHash, timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { Redis } from "@/lib/redis";
import { sendPreviewTestSms } from "@/lib/sms";

export const runtime = "nodejs";

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

export async function POST(req: NextRequest) {
  if (process.env.VERCEL_ENV !== "preview" || process.env.SMS_LIVE_TEST_ENABLED !== "true") {
    return NextResponse.json({ ok: false, error: "ابزار ارسال واقعی فقط در Preview و با مجوز فعال است." }, { status: 404 });
  }

  const expected = process.env.MANAGER_PASSWORD;
  if (!expected) {
    return NextResponse.json({ ok: false, error: "رمز مدیر برای Preview پیکربندی نشده است." }, { status: 503 });
  }

  let body: { password?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "درخواست نامعتبر است." }, { status: 400 });
  }

  const password = typeof body.password === "string" ? body.password : "";
  if (!safeEqual(password, expected)) {
    return NextResponse.json({ ok: false, error: "رمز مدیر صحیح نیست." }, { status: 401 });
  }

  // The destination is fixed server-side to the Preview manager phone.
  // Never accept a recipient from the browser request.
  const recipient = process.env.MANAGER_SMS_PHONE?.trim() ?? "";
  if (!/^09\d{9}$/.test(recipient)) {
    return NextResponse.json({ ok: false, error: "شماره مدیر برای تست پیامک در تنظیمات Preview معتبر نیست." }, { status: 503 });
  }

  let redis: Redis;
  try {
    redis = new Redis({
      url: process.env.REDIS_REST_URL ?? process.env.KV_REST_API_URL ?? "",
      token: process.env.REDIS_REST_TOKEN ?? process.env.KV_REST_API_TOKEN ?? "",
    });
  } catch {
    return NextResponse.json({ ok: false, error: "اتصال Redis آزمایشی پیکربندی نشده است؛ پیامکی ارسال نشد." }, { status: 503 });
  }

  // Persist the one-time claim before contacting the provider. It has no TTL:
  // even a timeout keeps the slot claimed, avoiding an accidental duplicate.
  // Redis keys are isolated by the Preview namespace.
  const key = `benitagold:sms-live-test:once:${createHash("sha256").update(recipient).digest("hex")}`;
  try {
    const result = await redis.set(key, "claimed", { nx: true });
    if (result !== "OK") {
      return NextResponse.json({ ok: false, error: "تست واقعی قبلاً شروع شده است؛ برای جلوگیری از ارسال تکراری، درخواست دیگری پذیرفته نمی‌شود." }, { status: 429 });
    }
  } catch {
    return NextResponse.json({ ok: false, error: "ثبت محدودیت یک‌بارمصرف در Redis ناموفق بود؛ پیامکی ارسال نشد." }, { status: 503 });
  }

  const result = await sendPreviewTestSms({
    to: recipient,
    message: "پیامک آزمایشی بنیتاگلد: اتصال پنل پیامک با موفقیت بررسی شد.",
  });

  if (!result.ok) {
    // Keep the one-time claim even on provider failure: a timeout can leave
    // delivery status uncertain, and retrying could send a duplicate.
    console.error("Preview live SMS test failed:", result.error);
    return NextResponse.json({
      ok: false,
      error: result.error ?? "پنل پیامک ارسال را تأیید نکرد؛ هیچ تأیید موفقی ثبت نشد.",
    }, { status: 502 });
  }

  return NextResponse.json({
    ok: true,
    sent: true,
    smsSent: true,
    statusCode: result.statusCode,
    message: "درخواست ارسال پیامک آزمایشی توسط پنل پذیرفته شد.",
  });
}
