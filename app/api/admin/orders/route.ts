import { NextRequest, NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { getIndividualOrderHistory } from "@/lib/individual-orders";
import { getMealPlan } from "@/lib/day-record";
import { clearManagerLoginFailures, isManagerLoginBlocked, registerManagerLoginFailure } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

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
    if (await isManagerLoginBlocked(ip)) {
      return NextResponse.json({ ok: false, error: "تعداد تلاش‌ها زیاد است؛ کمی بعد دوباره تلاش کنید." }, { status: 429 });
    }
    let body: { password?: unknown };
    try { body = await req.json(); }
    catch { return NextResponse.json({ ok: false, error: "درخواست نامعتبر است." }, { status: 400 }); }

    const password = typeof body.password === "string" ? body.password : "";
    const expected = process.env.MANAGER_PASSWORD;
    if (!expected) return NextResponse.json({ ok: false, error: "رمز مدیر روی سرور پیکربندی نشده است." }, { status: 503 });
    if (!safeEqual(password, expected)) {
      await registerManagerLoginFailure(ip);
      return NextResponse.json({ ok: false, error: "رمز مدیر اشتباه است." }, { status: 401 });
    }
    await clearManagerLoginFailures(ip);

    const records = await getIndividualOrderHistory(30);
    const history = await Promise.all(records.map(async (record) => {
      const meal = await getMealPlan(record.dateKey);
      const orders = Object.values(record.orders).map((order) => ({
        name: order.name,
        phone: order.phone,
        choice: order.choice,
        updatedAt: order.updatedAt,
      })).sort((a, b) => a.name.localeCompare(b.name, "fa"));
      const full = orders.filter((order) => order.choice === "full").length;
      const half = orders.filter((order) => order.choice === "half").length;
      const none = orders.filter((order) => order.choice === "none").length;
      return {
        dateKey: record.dateKey,
        mealName: meal?.name ?? null,
        archived: record.archived,
        archivedAt: record.archivedAt,
        total: orders.length,
        full,
        half,
        none,
        equivalentPortions: full + half / 2,
        orders,
      };
    }));
    return NextResponse.json({ ok: true, history });
  } catch (error) {
    console.error("Admin order history request failed:", error);
    return NextResponse.json({ ok: false, error: "سوابق سفارش‌ها فعلاً قابل دریافت نیست." }, { status: 503 });
  }
}
