import { NextRequest, NextResponse } from "next/server";
import { getEmployeeSession } from "@/lib/auth-session";
import { getEmployeeByPhone } from "@/lib/employee-auth";
import { getIndividualOrderRecord } from "@/lib/individual-orders";
import { getOrderTargetDateKey } from "@/lib/time-window";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(req: NextRequest) {
  const session = getEmployeeSession(req);
  if (!session) return NextResponse.json({ ok: false, error: "برای مشاهده سفارش ابتدا وارد شوید." }, { status: 401 });
  try {
    const employee = await getEmployeeByPhone(session.phone);
    if (!employee || (employee.sessionVersion ?? 1) !== session.sessionVersion) return NextResponse.json({ ok: false, error: "نشست شما معتبر نیست یا دسترسی حساب تغییر کرده است؛ دوباره وارد شوید." }, { status: 403 });
    const dateKey = getOrderTargetDateKey();
    const record = await getIndividualOrderRecord(dateKey);
    const order = record.orders[employee.id] ?? Object.values(record.orders).find((item) => item.phone === employee.phone);
    return NextResponse.json({ ok: true, dateKey, choice: order?.choice ?? null, updatedAt: order?.updatedAt ?? null });
  } catch (error) {
    console.error("Could not read employee order:", error);
    return NextResponse.json({ ok: false, error: "سفارش شخصی قابل دریافت نیست." }, { status: 503 });
  }
}
