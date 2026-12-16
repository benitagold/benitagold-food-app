import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { sendSms } from "@/lib/sms";

export const runtime = "nodejs";

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

export async function POST(req: NextRequest) {
  // This route must never be available in Production.
  if (process.env.VERCEL_ENV !== "preview") {
    return NextResponse.json({ ok: false, error: "این ابزار فقط در نسخه آزمایشی فعال است." }, { status: 404 });
  }
  if (process.env.SMS_MODE !== "mock") {
    return NextResponse.json({ ok: false, error: "حالت شبیه‌سازی پیامک فعال نیست." }, { status: 503 });
  }

  const expected = process.env.MANAGER_PASSWORD;
  if (!expected) {
    return NextResponse.json({ ok: false, error: "رمز مدیر برای نسخه آزمایشی پیکربندی نشده است." }, { status: 503 });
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

  // This is a deliberately synthetic destination. sendSms returns from its
  // Preview mock branch before any provider, credential, or fetch is accessed.
  const result = await sendSms({
    to: "PREVIEW-ONLY-NO-RECIPIENT",
    message: "BenitaGold Preview SMS simulation",
  });

  if (!result.ok || result.simulated !== true) {
    console.error("Preview SMS simulation did not enter the mock transport.");
    return NextResponse.json({ ok: false, error: "اجرای شبیه‌سازی پیامک ناموفق بود." }, { status: 503 });
  }

  return NextResponse.json({
    ok: true,
    simulated: true,
    smsSent: false,
    providerContacted: false,
    message: "شبیه‌سازی موفق بود؛ هیچ پیامکی ارسال نشد.",
  });
}
