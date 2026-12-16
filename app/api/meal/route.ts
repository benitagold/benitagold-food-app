import { NextResponse } from "next/server";
import { getMealPlan } from "@/lib/day-record";
import { getOrderTargetDateKey, getTehranDateKey } from "@/lib/time-window";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET() {
  if (process.env.VERCEL_ENV !== "production" && process.env.PREVIEW_REDIS_READY !== "true") {
    return NextResponse.json({ ok: false, error: "نسخه آزمایشی هنوز به پایگاه داده مستقل متصل نشده است." }, { status: 503 });
  }
  const dateKey = getOrderTargetDateKey();
  const meal = await getMealPlan(dateKey);
  return NextResponse.json({ dateKey, meal, mealFor: dateKey === getTehranDateKey() ? "today" : "tomorrow" });
}
