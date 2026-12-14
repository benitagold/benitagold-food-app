import { NextRequest, NextResponse } from "next/server";
import { getOrderWindowStatus, formatTehranTimestamp, getTehranDateKey } from "@/lib/time-window";
import { sendSms, buildMealReportMessage } from "@/lib/sms";
import { checkAndRegisterSubmission } from "@/lib/rate-limit";
import { recordSubmission, markSmsSent, claimSmsSend, releaseSmsClaim, getMealPlan, type Location, type PortionCounts } from "@/lib/day-record";
export const runtime = "nodejs";
const TARGET_PHONE = "09131885395";
const MAX_PORTIONS_PER_FIELD = 1000;
const LOCATION_LABELS: Record<Location, string> = {
  gallery: "گالری بنیتا گلد", office: "دفتر حکیم بنیتا گلد",
  marketing: "دفتر دیجیتال مارکتینگ حکیم بنیتا گلد",
};
interface RequestBody { location: unknown; password: unknown; fullCount: unknown; halfCount: unknown; idempotencyKey: unknown; }
function validCount(v: unknown): v is number {
  return typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= MAX_PORTIONS_PER_FIELD;
}
function expectedPassword(location: Location): string | undefined {
  if (location === "gallery") return process.env.GALLERY_PASSWORD;
  if (location === "office") return process.env.OFFICE_PASSWORD;
  return process.env.MARKETING_PASSWORD;
}
function clientKey(req: NextRequest) {
  return req.headers.get("x-forwarded-for")?.split(",")[0].trim() ?? "unknown-client";
}
export async function POST(req: NextRequest) {
  let body: RequestBody;
  try { body = await req.json(); }
  catch { return NextResponse.json({ ok: false, error: "بدنه درخواست نامعتبر است." }, { status: 400 }); }
  const { location, password, fullCount, halfCount, idempotencyKey } = body;
  if (location !== "gallery" && location !== "office" && location !== "marketing") {
    return NextResponse.json({ ok: false, error: "محل نامعتبر است." }, { status: 400 });
  }
  if (typeof idempotencyKey !== "string" || idempotencyKey.length < 8 || idempotencyKey.length > 100) {
    return NextResponse.json({ ok: false, error: "شناسه ثبت نامعتبر است." }, { status: 400 });
  }
  if (!validCount(fullCount) || !validCount(halfCount) || fullCount + halfCount < 1) {
    return NextResponse.json({ ok: false, error: "حداقل یک پرس کامل یا نصف‌پرس ثبت کنید." }, { status: 400 });
  }
  const windowStatus = getOrderWindowStatus();
  if (!windowStatus.isOpen) return NextResponse.json({ ok: false, error: windowStatus.message }, { status: 403 });
  const expected = expectedPassword(location as Location);
  if (!expected) return NextResponse.json({ ok: false, error: "رمز این بخش روی سرور تنظیم نشده است." }, { status: 500 });
  if (typeof password !== "string" || password !== expected) {
    return NextResponse.json({ ok: false, error: "رمز عبور اشتباه است." }, { status: 401 });
  }
  const guard = checkAndRegisterSubmission(`${clientKey(req)}:${location}`, idempotencyKey);
  if (!guard.allowed) return NextResponse.json({ ok: false, error: guard.reason ?? "درخواست تکراری است." }, { status: 429 });
  const portions: PortionCounts = { full: fullCount, half: halfCount };
  const { record, justCompleted, dateKey } = await recordSubmission(location as Location, portions);
  const missing = (["gallery", "office", "marketing"] as Location[])
    .filter((key) => record[key] === null).map((key) => LOCATION_LABELS[key]);
  if (missing.length) {
    return NextResponse.json({ ok: true, waiting: true, location, portions, waitingFor: missing.join(" و ") });
  }
  let smsSent = record.smsSent;
  if (justCompleted && !smsSent && await claimSmsSend(dateKey)) {
    const meal = await getMealPlan(dateKey);
    const message = buildMealReportMessage({
      galleryCount: record.gallery!, officeCount: record.office!, marketingCount: record.marketing!,
      timestampFa: formatTehranTimestamp(), mealName: meal?.name,
    });
    const sms = await sendSms({ to: TARGET_PHONE, message });
    if (!sms.ok) {
      await releaseSmsClaim(dateKey);
      return NextResponse.json({
        ok: false, error: `اطلاعات ثبت شد اما ارسال پیامک ناموفق بود: ${sms.error ?? "خطای نامشخص"}`,
      }, { status: 502 });
    }
    await markSmsSent(dateKey);
    smsSent = true;
  }
  const totalPeople = [record.gallery, record.office, record.marketing].reduce((s, p) => s + (p ? p.full + p.half : 0), 0);
  const totalEquivalent = [record.gallery, record.office, record.marketing].reduce((s, p) => s + (p ? p.full + p.half / 2 : 0), 0);
  return NextResponse.json({ ok: true, waiting: false, justCompleted, totalPeople, totalEquivalent, smsSent });
}
