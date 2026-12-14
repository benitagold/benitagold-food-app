import { NextRequest, NextResponse } from "next/server";
import { getOrderWindowStatus, getOrderTargetDateKey } from "@/lib/time-window";
import { getMealPlan } from "@/lib/day-record";
import { saveIndividualOrder, type OrderChoice } from "@/lib/individual-orders";

export const runtime = "nodejs";
function englishDigits(value: string) {
  return value
    .replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)))
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)));
}
function normalizePhone(value: string) {
  let phone = englishDigits(value).replace(/[\s()-]/g, "");
  if (phone.startsWith("+98")) phone = "0" + phone.slice(3);
  else if (phone.startsWith("0098")) phone = "0" + phone.slice(4);
  return phone;
}
export async function POST(req: NextRequest) {
  if (process.env.VERCEL_ENV !== "production" && process.env.PREVIEW_REDIS_READY !== "true") {
    return NextResponse.json({ ok: false, error: "نسخه آزمایشی هنوز به پایگاه داده مستقل متصل نشده است." }, { status: 503 });
  }
  let body: { name?: unknown; phone?: unknown; choice?: unknown };
  try { body = await req.json(); }
  catch { return NextResponse.json({ ok: false, error: "اطلاعات ارسالی معتبر نیست." }, { status: 400 }); }

  const name = typeof body.name === "string" ? body.name.trim().replace(/\s+/g, " ") : "";
  const phone = typeof body.phone === "string" ? normalizePhone(body.phone) : "";
  const choice = body.choice;
  if (name.length < 2 || name.length > 60) {
    return NextResponse.json({ ok: false, error: "نام باید بین ۲ تا ۶۰ نویسه باشد." }, { status: 400 });
  }
  if (!/^09\d{9}$/.test(phone)) {
    return NextResponse.json({ ok: false, error: "شماره موبایل را به شکل ۰۹۱۲۳۴۵۶۷۸۹ وارد کنید." }, { status: 400 });
  }
  if (choice !== "full" && choice !== "half" && choice !== "none") {
    return NextResponse.json({ ok: false, error: "نوع سفارش را انتخاب کنید." }, { status: 400 });
  }

  const windowStatus = getOrderWindowStatus();
  if (!windowStatus.isOpen) {
    return NextResponse.json({ ok: false, error: windowStatus.message }, { status: 403 });
  }
  const dateKey = getOrderTargetDateKey();
  const meal = await getMealPlan(dateKey);
  if (!meal?.name?.trim()) {
    return NextResponse.json({ ok: false, error: "هنوز غذای این روز توسط مدیر ثبت نشده است." }, { status: 409 });
  }
  try {
    const result = await saveIndividualOrder(dateKey, { name, phone, choice: choice as OrderChoice });
    if (result === "locked") {
      return NextResponse.json({ ok: false, error: "مهلت ثبت سفارش تمام شده یا گزارش نهایی در حال ارسال است." }, { status: 409 });
    }
    return NextResponse.json({ ok: true, saved: true, dateKey, choice });
  } catch (error) {
    console.error("Individual meal order could not be saved:", error);
    return NextResponse.json({ ok: false, error: "ذخیره سفارش موقتاً انجام نشد؛ دوباره تلاش کنید." }, { status: 503 });
  }
}
