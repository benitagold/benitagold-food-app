import { NextRequest, NextResponse } from "next/server";
import { consumeEmployeeOtp, getAuthMode, getEmployeeByPhone, normalizePhone } from "@/lib/employee-auth";
import { attachEmployeeSession } from "@/lib/auth-session";
export const runtime = "nodejs";
function englishDigits(value: string) {
  return value.replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d))).replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)));
}
export async function POST(req: NextRequest) {
  if (getAuthMode() !== "otp") return NextResponse.json({ ok: false, error: "ورود با کد پیامکی در این نصب فعال نیست." }, { status: 403 });
  let body: { phone?: unknown; code?: unknown };
  try { body = await req.json(); } catch { return NextResponse.json({ ok: false, error: "درخواست نامعتبر است." }, { status: 400 }); }
  const phone = typeof body.phone === "string" ? normalizePhone(body.phone) : "";
  const code = typeof body.code === "string" ? englishDigits(body.code).replace(/\s/g, "") : "";
  if (!/^09\d{9}$/.test(phone) || !/^\d{6}$/.test(code)) return NextResponse.json({ ok: false, error: "شماره موبایل یا کد ورود معتبر نیست." }, { status: 400 });
  try {
    const employee = await getEmployeeByPhone(phone);
    if (!employee) return NextResponse.json({ ok: false, error: "کد ورود معتبر نیست یا منقضی شده است." }, { status: 401 });
    const result = await consumeEmployeeOtp(phone, code);
    if (result !== "verified") {
      const message = result === "locked" ? "تعداد تلاش‌های واردکردن کد بیش از حد مجاز است." : result === "expired" ? "کد ورود منقضی شده است؛ کد تازه درخواست کنید." : "کد ورود صحیح نیست.";
      return NextResponse.json({ ok: false, error: message }, { status: 401 });
    }
    const response = NextResponse.json({ ok: true, user: { name: employee.name, phone: employee.phone } });
    return attachEmployeeSession(response, { name: employee.name, phone: employee.phone, username: null, mode: "otp", sessionVersion: employee.sessionVersion ?? 1 });
  } catch (error) {
    console.error("OTP verification failed:", error);
    return NextResponse.json({ ok: false, error: "تأیید کد ورود موقتاً انجام نشد." }, { status: 503 });
  }
}
