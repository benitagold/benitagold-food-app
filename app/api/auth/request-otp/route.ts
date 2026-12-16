import { randomInt } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { cancelEmployeeOtp, claimOtpRequestIp, getAuthMode, getEmployeeByPhone, isEmployeeLoginBlocked, normalizePhone, requestEmployeeOtp } from "@/lib/employee-auth";
import { sendVerificationCode } from "@/lib/sms";
export const runtime = "nodejs";
function clientIp(req: NextRequest) {
  return req.headers.get("x-real-ip")?.trim() || req.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim() || "unknown";
}
export async function POST(req: NextRequest) {
  if (getAuthMode() !== "otp") return NextResponse.json({ ok: false, error: "ورود با کد پیامکی در این نصب فعال نیست." }, { status: 403 });
  let body: { phone?: unknown };
  try { body = await req.json(); } catch { return NextResponse.json({ ok: false, error: "درخواست نامعتبر است." }, { status: 400 }); }
  const phone = typeof body.phone === "string" ? normalizePhone(body.phone) : "";
  if (!/^09\d{9}$/.test(phone)) return NextResponse.json({ ok: false, error: "شماره موبایل معتبر نیست." }, { status: 400 });
  const ip = clientIp(req);
  try {
    if (await isEmployeeLoginBlocked(ip)) return NextResponse.json({ ok: false, error: "تعداد درخواست‌ها زیاد است؛ کمی بعد دوباره تلاش کنید." }, { status: 429 });
    if (!(await claimOtpRequestIp(ip))) return NextResponse.json({ ok: false, error: "برای درخواست کد جدید چند ثانیه صبر کنید." }, { status: 429 });
    const employee = await getEmployeeByPhone(phone);
    // Do not disclose whether a phone number belongs to an employee.
    if (!employee) return NextResponse.json({ ok: true, message: "اگر شماره در فهرست کارکنان فعال باشد، کد ورود ارسال می‌شود." });
    const code = String(randomInt(100000, 1_000_000));
    const claim = await requestEmployeeOtp(phone, code);
    if (claim === "cooldown") return NextResponse.json({ ok: false, error: "برای ارسال کد جدید باید ۶۰ ثانیه صبر کنید." }, { status: 429 });
    const sent = await sendVerificationCode(phone, code);
    if (!sent.ok) {
      await cancelEmployeeOtp(phone);
      console.error("OTP SMS failed:", sent.error);
      return NextResponse.json({ ok: false, error: "ارسال کد پیامکی ناموفق بود؛ تنظیمات درگاه پیامک را بررسی کنید." }, { status: 502 });
    }
    return NextResponse.json({ ok: true, message: "کد ورود ارسال شد." });
  } catch (error) {
    console.error("OTP request failed:", error);
    return NextResponse.json({ ok: false, error: "درخواست کد ورود موقتاً انجام نشد." }, { status: 503 });
  }
}
