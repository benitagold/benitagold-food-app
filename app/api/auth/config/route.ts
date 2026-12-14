import { NextResponse } from "next/server";
import { getAuthMode } from "@/lib/employee-auth";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET() {
  const mode = getAuthMode();
  if (!mode) return NextResponse.json({ ok: false, error: "روش ورود کارکنان در تنظیمات سرور انتخاب نشده است." }, { status: 503 });
  return NextResponse.json({ ok: true, mode });
}
