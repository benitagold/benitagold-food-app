import { NextRequest, NextResponse } from "next/server";
import { getOrderWindowStatus, formatTehranTimestamp, getTehranDateKey } from "@/lib/time-window";
import { sendSms, buildMealReportMessage } from "@/lib/sms";
import { checkAndRegisterSubmission } from "@/lib/rate-limit";
import {
  recordSubmission,
  archiveDayAfterReportSent,
  claimSmsSend,
  releaseSmsClaim,
  getMealPlan,
  type Location,
  type PortionCounts,
} from "@/lib/day-record";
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
  return req.headers.get("x-real-ip")?.trim()
    ?? req.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim()
    ?? "unknown-client";
}
export async function POST(req: NextRequest) {
  if (process.env.VERCEL_ENV !== "production" && process.env.PREVIEW_REDIS_READY !== "true") {
    return NextResponse.json(
      { ok: false, error: "نسخه آزمایشی تا زمان اتصال پایگاه داده مستقل فعال نیست." },
      { status: 503 }
    );
  }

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
  let guard;
  try {
    guard = await checkAndRegisterSubmission(`${clientKey(req)}:${location}`, idempotencyKey);
  } catch (error) {
    console.error("Could not apply shared submission rate limit:", error);
    return NextResponse.json(
      { ok: false, error: "سامانه کنترل ثبت موقتاً در دسترس نیست. دوباره تلاش کنید." },
      { status: 503 }
    );
  }
  if (!guard.allowed) {
    return NextResponse.json(
      { ok: false, error: guard.reason ?? "درخواست تکراری است." },
      { status: 429 }
    );
  }
  const portions: PortionCounts = { full: fullCount, half: halfCount };
  let submission: Awaited<ReturnType<typeof recordSubmission>>;
  try {
    submission = await recordSubmission(location as Location, portions);
  } catch (error) {
    console.error("Could not persist location submission:", error);
    return NextResponse.json(
      { ok: false, error: "ذخیره اطلاعات موقتاً ناموفق بود. دوباره تلاش کنید." },
      { status: 503 }
    );
  }
  const { record, justCompleted, locked, reporting, dateKey } = submission;
  if (locked || reporting) {
    return NextResponse.json(
      {
        ok: false,
        error: locked
          ? "گزارش این روز نهایی و بایگانی شده است؛ ثبت جدید امکان‌پذیر نیست."
          : "گزارش نهایی در حال ارسال است؛ پس از پایان ارسال، ثبت جدید برای این روز بسته می‌شود.",
      },
      { status: 409 }
    );
  }
  const missing = (["gallery", "office", "marketing"] as Location[])
    .filter((key) => record[key] === null).map((key) => LOCATION_LABELS[key]);
  if (missing.length) {
    return NextResponse.json({ ok: true, waiting: true, location, portions, waitingFor: missing.join(" و ") });
  }
  let smsSent = record.smsSent;
  if (!smsSent && await claimSmsSend(dateKey)) {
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
    const archived = await archiveDayAfterReportSent(dateKey, "all-submissions-complete");
    if (!archived) {
      console.error("Report SMS sent but day archive did not complete:", { dateKey });
    }
    smsSent = true;
  } else if (smsSent) {
    // Recover an archive if the process stopped after marking the SMS as sent.
    await archiveDayAfterReportSent(dateKey, "recovered-after-report");
  }
  const totalPeople = [record.gallery, record.office, record.marketing].reduce((s, p) => s + (p ? p.full + p.half : 0), 0);
  const totalEquivalent = [record.gallery, record.office, record.marketing].reduce((s, p) => s + (p ? p.full + p.half / 2 : 0), 0);
  return NextResponse.json({ ok: true, waiting: false, justCompleted, totalPeople, totalEquivalent, smsSent });
}
