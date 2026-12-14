import { NextResponse } from "next/server";
export const runtime = "nodejs";
export async function POST() {
  return NextResponse.json(
    { ok: false, error: "ثبت تجمیعی محل‌ها غیرفعال شده است؛ هر شخص باید سفارش خودش را ثبت کند." },
    { status: 410 }
  );
}
