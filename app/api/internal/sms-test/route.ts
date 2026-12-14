import { NextRequest, NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { sendSms } from "@/lib/sms";

export const runtime = "nodejs";

function authorized(req: NextRequest): boolean {
  const expected = process.env.CRON_SECRET;
  const supplied = req.headers.get("authorization")?.replace(/^Bearer\\s+/i, "");
  if (!expected || !supplied) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(supplied);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function POST(req: NextRequest) {
  if (process.env.VERCEL_ENV !== "production") {
    return NextResponse.json({ ok: false, error: "Not found" }, { status: 404 });
  }
  if (!authorized(req)) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }

  const phone = process.env.MANAGER_SMS_PHONE?.replace(/\\s+/g, "");
  if (!phone || !/^09\\d{9}$/.test(phone)) {
    return NextResponse.json({ ok: false, error: "Manager phone is missing or invalid." }, { status: 503 });
  }

  const message = "🧪 پیام آزمایشی سامانه برنامه غذایی بنیتاگلد؛ این پیام برای بررسی اتصال پنل پیامک ارسال شده است.";
  const result = await sendSms({ to: phone, message });

  if (!result.ok) {
    console.error("One-time manager SMS test failed.", {
      statusCode: result.statusCode ?? null,
      error: result.error ?? "Unknown SMS gateway error",
    });
    return NextResponse.json({
      ok: false,
      gatewayAccepted: false,
      statusCode: result.statusCode ?? null,
      error: result.error ?? "SMS gateway rejected the request.",
    }, { status: 502 });
  }

  const providerReference =
    typeof result.raw?.data === "number" || typeof result.raw?.data === "string"
      ? result.raw.data
      : null;

  console.info("One-time manager SMS test accepted by gateway.", {
    statusCode: result.statusCode ?? null,
    providerReference,
  });

  return NextResponse.json({
    ok: true,
    gatewayAccepted: true,
    statusCode: result.statusCode ?? null,
    providerReference,
    note: "Gateway acceptance does not confirm handset delivery.",
  });
}
