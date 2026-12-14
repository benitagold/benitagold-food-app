import { NextRequest, NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { saveMealPlan } from "@/lib/day-record";
import { getManagerWindowStatus, getNextTehranDateKey } from "@/lib/time-window";

export const runtime = "nodejs";
const attempts = new Map<string, { count: number; resetAt: number }>();
function safeEqual(a: string, b: string) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}
function clientIp(req: NextRequest) {
  return req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
}
export async function POST(req: NextRequest) {
  const ip = clientIp(req);
  const now = Date.now();
  const entry = attempts.get(ip);
  if (entry && entry.resetAt > now && entry.count >= 8) {
    return NextResponse.json({ ok: false, error: "تعداد تلاش‌ها زیاد است. کمی بعد دوباره امتحان کنید." }, { status: 429 });
  }
  try {
    const body = await req.json();
    const password = typeof body.password === "string" ? body.password : "";
    const mealName = typeof body.mealName === "string" ? body.mealName.trim() : "";
    const expected = process.env.MANAGER_PASSWORD;
    if (!expected) {
      return NextResponse.json({ ok: false, error: "رمز مدیر روی سرور پیکربندی نشده است." }, { status: 503 });
    }
    if (!safeEqual(password, expected)) {
      const current = entry && entry.resetAt > now ? entry : { count: 0, resetAt: now + 15 * 60_000 };
      current.count += 1;
      attempts.set(ip, current);
      return NextResponse.json({ ok: false, error: "رمز مدیر اشتباه است." }, { status: 401 });
    }
    attempts.delete(ip);
    if (!getManagerWindowStatus().isOpen) {
      return NextResponse.json({ ok: false, error: getManagerWindowStatus().message }, { status: 403 });
    }
    if (!mealName || mealName.length > 100) {
      return NextResponse.json({ ok: false, error: "نام غذا باید بین ۱ تا ۱۰۰ نویسه باشد." }, { status: 400 });
    }
    const targetDate = getNextTehranDateKey();
    await saveMealPlan(targetDate, mealName);
    return NextResponse.json({ ok: true, targetDate, mealName });
  } catch {
    return NextResponse.json({ ok: false, error: "درخواست نامعتبر یا خطا در ذخیره‌سازی غذا." }, { status: 400 });
  }
}
