import { NextResponse } from "next/server";
import { getMealPlan } from "@/lib/day-record";
import { getTehranDateKey } from "@/lib/time-window";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET() {
  const dateKey = getTehranDateKey();
  const meal = await getMealPlan(dateKey);
  return NextResponse.json({ dateKey, meal });
}
