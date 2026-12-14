import { NextResponse } from "next/server";
import { getMealPlan } from "@/lib/day-record";
import { getManagerWindowStatus, getNextTehranDateKey, getTehranDateKey } from "@/lib/time-window";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET() {
  if (process.env.VERCEL_ENV !== "production" && process.env.PREVIEW_REDIS_READY !== "true") {
    return NextResponse.json(
      { ok: false, error: "نسخه آزمایشی هنوز به پایگاه داده مستقل متصل نشده است." },
      { status: 503 }
    );
  }

  // During the manager's evening planning window, visitors see tomorrow's menu
  // immediately after it is saved; from midnight onward it becomes today's menu.
  const showingTomorrow = getManagerWindowStatus().isOpen;
  const dateKey = showingTomorrow ? getNextTehranDateKey() : getTehranDateKey();
  const meal = await getMealPlan(dateKey);
  return NextResponse.json({ dateKey, meal, mealFor: showingTomorrow ? "tomorrow" : "today" });
}
