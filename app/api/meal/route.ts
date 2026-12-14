import { NextResponse } from "next/server";
import { getMealPlan } from "@/lib/day-record";
import { getManagerWindowStatus, getNextTehranDateKey, getTehranDateKey } from "@/lib/time-window";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET() {
  // During the manager's evening planning window, visitors see tomorrow's menu
  // immediately after it is saved; from midnight onward it becomes today's menu.
  const showingTomorrow = getManagerWindowStatus().isOpen;
  const dateKey = showingTomorrow ? getNextTehranDateKey() : getTehranDateKey();
  const meal = await getMealPlan(dateKey);
  return NextResponse.json({ dateKey, meal, mealFor: showingTomorrow ? "tomorrow" : "today" });
}
