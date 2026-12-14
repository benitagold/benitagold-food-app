import { NextRequest, NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { createEmployee, getAuthMode, hashEmployeePassword, listEmployees, normalizePhone, normalizeUsername, setEmployeeActive, toPublicEmployee, updateEmployee } from "@/lib/employee-auth";
import { clearManagerLoginFailures, isManagerLoginBlocked, registerManagerLoginFailure } from "@/lib/rate-limit";
export const runtime = "nodejs";

function safeEqual(a: string, b: string) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}
function clientIp(req: NextRequest) {
  return req.headers.get("x-real-ip")?.trim() || req.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim() || "unknown";
}

export async function POST(req: NextRequest) {
  const ip = clientIp(req);
  try {
    if (await isManagerLoginBlocked(ip)) return NextResponse.json({ ok: false, error: "تعداد تلاش‌ها زیاد است؛ کمی بعد دوباره تلاش کنید." }, { status: 429 });
    const body = await req.json() as { password?: unknown; action?: unknown; name?: unknown; phone?: unknown; username?: unknown; employeePassword?: unknown; active?: unknown; oldPhone?: unknown };
    const password = typeof body.password === "string" ? body.password : "";
    const expected = process.env.MANAGER_PASSWORD;
    if (!expected) return NextResponse.json({ ok: false, error: "رمز مدیر روی سرور پیکربندی نشده است." }, { status: 503 });
    if (!safeEqual(password, expected)) {
      await registerManagerLoginFailure(ip);
      return NextResponse.json({ ok: false, error: "رمز مدیر اشتباه است." }, { status: 401 });
    }
    await clearManagerLoginFailures(ip);

    const mode = getAuthMode();
    if (!mode) return NextResponse.json({ ok: false, error: "روش ورود کارکنان در تنظیمات سرور انتخاب نشده است." }, { status: 503 });

    if (body.action === "list") {
      const employees = await listEmployees();
      return NextResponse.json({ ok: true, employees: employees.map(toPublicEmployee), mode });
    }

    if (body.action === "create") {
      const name = typeof body.name === "string" ? body.name.trim().replace(/\s+/g, " ") : "";
      const phone = typeof body.phone === "string" ? normalizePhone(body.phone) : "";
      const username = mode === "employee" && typeof body.username === "string" ? normalizeUsername(body.username) : null;
      const employeePassword = mode === "employee" && typeof body.employeePassword === "string" ? body.employeePassword : "";
      if (name.length < 2 || name.length > 60) return NextResponse.json({ ok: false, error: "نام باید بین ۲ تا ۶۰ نویسه باشد." }, { status: 400 });
      if (!/^09\d{9}$/.test(phone)) return NextResponse.json({ ok: false, error: "شماره موبایل معتبر نیست." }, { status: 400 });
      if (mode === "employee" && (!username || !/^[a-z0-9._-]{3,40}$/.test(username))) return NextResponse.json({ ok: false, error: "نام کاربری باید ۳ تا ۴۰ نویسه و شامل حروف انگلیسی، عدد، نقطه، خط تیره یا زیرخط باشد." }, { status: 400 });
      let passwordHash: string | null = null;
      if (mode === "employee") {
        try { passwordHash = hashEmployeePassword(employeePassword); }
        catch (error) { return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "رمز عبور نامعتبر است." }, { status: 400 }); }
      }
      const result = await createEmployee({ name, phone, username, passwordHash });
      if (result === "duplicate") return NextResponse.json({ ok: false, error: "این شماره موبایل یا نام کاربری قبلاً ثبت شده است." }, { status: 409 });
      return NextResponse.json({ ok: true, created: true });
    }

    if (body.action === "update") {
      const oldPhone = typeof body.oldPhone === "string" ? normalizePhone(body.oldPhone) : "";
      const name = typeof body.name === "string" ? body.name.trim().replace(/\\s+/g, " ") : "";
      const phone = typeof body.phone === "string" ? normalizePhone(body.phone) : "";
      const username = mode === "employee" && typeof body.username === "string" ? normalizeUsername(body.username) : null;
      const employeePassword = mode === "employee" && typeof body.employeePassword === "string" ? body.employeePassword : "";
      if (!/^09\\d{9}$/.test(oldPhone) || !/^09\\d{9}$/.test(phone)) return NextResponse.json({ ok: false, error: "شماره موبایل معتبر نیست." }, { status: 400 });
      if (name.length < 2 || name.length > 60) return NextResponse.json({ ok: false, error: "نام باید بین ۲ تا ۶۰ نویسه باشد." }, { status: 400 });
      if (mode === "employee" && (!username || !/^[a-z0-9._-]{3,40}$/.test(username))) return NextResponse.json({ ok: false, error: "نام کاربری معتبر نیست." }, { status: 400 });
      let passwordHash: string | null = null;
      if (employeePassword) {
        try { passwordHash = hashEmployeePassword(employeePassword); }
        catch (error) { return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "رمز عبور نامعتبر است." }, { status: 400 }); }
      }
      const result = await updateEmployee({ oldPhone, name, phone, username, passwordHash });
      if (result === "duplicate") return NextResponse.json({ ok: false, error: "این شماره موبایل یا نام کاربری قبلاً ثبت شده است." }, { status: 409 });
      if (result === "missing") return NextResponse.json({ ok: false, error: "کارمند پیدا نشد." }, { status: 404 });
      return NextResponse.json({ ok: true, updated: true });
    }

    if (body.action === "set-active") {
      const phone = typeof body.phone === "string" ? normalizePhone(body.phone) : "";
      if (!/^09\d{9}$/.test(phone) || typeof body.active !== "boolean") return NextResponse.json({ ok: false, error: "اطلاعات تغییر وضعیت معتبر نیست." }, { status: 400 });
      const updated = await setEmployeeActive(phone, body.active);
      return updated ? NextResponse.json({ ok: true }) : NextResponse.json({ ok: false, error: "کارمند پیدا نشد." }, { status: 404 });
    }

    return NextResponse.json({ ok: false, error: "عملیات نامعتبر است." }, { status: 400 });
  } catch (error) {
    console.error("Employee administration failed:", error);
    return NextResponse.json({ ok: false, error: "عملیات مدیریت کارکنان انجام نشد." }, { status: 503 });
  }
}
