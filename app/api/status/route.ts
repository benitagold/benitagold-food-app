import { NextResponse } from "next/server";
import { getOrderWindowStatus, getOrderTargetDateKey } from "@/lib/time-window";
import { getMealPlan } from "@/lib/day-record";
import { getIndividualOrderRecord } from "@/lib/individual-orders";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET() {
  if (process.env.VERCEL_ENV !== "production" && process.env.PREVIEW_REDIS_READY !== "true") {
    return NextResponse.json({ ok: false, error: "نسخه آزمایشی هنوز به پایگاه داده مستقل متصل نشده است." }, { status: 503 });
  }
  try {
    const dateKey = getOrderTargetDateKey();
    const [record, meal] = await Promise.all([
      getIndividualOrderRecord(dateKey),
      getMealPlan(dateKey),
    ]);
    const orders = Object.values(record.orders);
    const isOpen = getOrderWindowStatus().isOpen && Boolean(meal?.name?.trim()) && !record.archived && !record.smsClaimed;
    return NextResponse.json({
      ok: true, dateKey, isOpen, mealRegistered: Boolean(meal?.name?.trim()),
      message: record.archived || record.smsSent
        ? "مهلت سفارش این روز پایان یافته و گزارش نهایی ثبت شده است."
        : !meal?.name?.trim()
          ? "به‌محض ثبت غذای روز بعد توسط مدیر، فرم سفارش فعال می‌شود."
          : getOrderWindowStatus().message,
      totalOrders: orders.length,
      fullCount: orders.filter((o) => o.choice === "full").length,
      halfCount: orders.filter((o) => o.choice === "half").length,
      noMealCount: orders.filter((o) => o.choice === "none").length,
      reportSent: record.smsSent,
    });
  } catch (error) {
    console.error("Could not read individual meal order status:", error);
    return NextResponse.json({ ok: false, error: "وضعیت سفارش‌ها فعلاً قابل دریافت نیست." }, { status: 503 });
  }
}
