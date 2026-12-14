import { NextRequest, NextResponse } from "next/server";
import { getAuthMode, getEmployeeByUsername, normalizeUsername, verifyEmployeePassword, isEmployeeLoginBlocked, registerEmployeeLoginFailure, clearEmployeeLoginFailures } from "@/lib/employee-auth";
import { attachEmployeeSession } from "@/lib/auth-session";
export const runtime = "nodejs";
function clientIp(req: NextRequest) {
  return req.headers.get("x-real-ip")?.trim() || req.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim() || "unknown";
}
export async function POST(req: NextRequest) {
  if (getAuthMode() !== "employee") return NextResponse.json({ ok: false, error: "ورود با حساب پرسنلی در این نصب فعال نیست." }, { status: 403 });
  let body: { username?: unknown; password?: unknown };
  try { body = await req.json(); } catch { return NextResponse.json({ ok: false, error: "درخواست نامعتبر است." }, { status: 400 }); }
  const username = typeof body.username === "string" ? normalizeUsername(body.username) : "";
  const password = typeof body.password === "string" ? body.password : "";
  const ip = clientIp(req);
  try {
    if (await isEmployeeLoginBlocked(ip)) return NextResponse.json({ ok: false, error: "تعداد تلاش‌های ورود زیاد است؛ ۱۵ دقیقه بعد دوباره تلاش کنید." }, { status: 429 });
    const employee = await getEmployeeByUsername(username);
    if (!employee || !verifyEmployeePassword(password, employee.passwordHash)) {
      await registerEmployeeLoginFailure(ip);
      return NextResponse.json({ ok: false, error: "نام کاربری یا رمز عبور صحیح نیست." }, { status: 401 });
    }
    await clearEmployeeLoginFailures(ip);
    const response = NextResponse.json({ ok: true, user: { name: employee.name, phone: employee.phone } });
    return attachEmployeeSession(response, { name: employee.name, phone: employee.phone, username: employee.username, mode: "employee", sessionVersion: employee.sessionVersion ?? 1 });
  } catch (error) {
    console.error("Employee login failed:", error);
    return NextResponse.json({ ok: false, error: "ورود موقتاً امکان‌پذیر نیست؛ تنظیمات سامانه را بررسی کنید." }, { status: 503 });
  }
}
