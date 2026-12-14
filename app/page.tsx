"use client";
import Image from "next/image";
import { useEffect, useState } from "react";
import { getOrderWindowStatus, formatTehranTimestamp } from "@/lib/time-window";

type Location = "gallery" | "office" | "marketing";
type SubmitState =
  | { phase: "idle" }
  | { phase: "submitting" }
  | { phase: "waiting"; waitingFor: string }
  | { phase: "complete"; totalPeople: number; totalEquivalent: number; smsSent: boolean }
  | { phase: "error"; message: string };
interface DayStatus { gallerySubmitted: boolean; officeSubmitted: boolean; marketingSubmitted: boolean; smsSent: boolean; }
interface MealInfo { name: string; updatedAt: string; }

function LocationCard({ location, title, responsibleName, disabled, alreadySubmittedToday }: {
  location: Location; title: string; responsibleName: string; disabled: boolean; alreadySubmittedToday: boolean;
}) {
  const [password, setPassword] = useState("");
  const [fullCount, setFullCount] = useState("0");
  const [halfCount, setHalfCount] = useState("0");
  const [submitState, setSubmitState] = useState<SubmitState>({ phase: "idle" });
  const full = Number(fullCount); const half = Number(halfCount);
  const valid = Number.isInteger(full) && full >= 0 && full <= 1000 &&
    Number.isInteger(half) && half >= 0 && half <= 1000 && full + half > 0;
  const canSubmit = !disabled && password.length > 0 && valid && submitState.phase !== "submitting";
  async function handleSubmit() {
    if (!canSubmit) return;
    setSubmitState({ phase: "submitting" });
    const idempotencyKey = typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    try {
      const res = await fetch("/api/submit-location", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ location, password, fullCount: full, halfCount: half, idempotencyKey }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) { setSubmitState({ phase: "error", message: data.error ?? "ثبت ناموفق بود." }); return; }
      if (data.waiting) setSubmitState({ phase: "waiting", waitingFor: data.waitingFor });
      else setSubmitState({ phase: "complete", totalPeople: data.totalPeople, totalEquivalent: data.totalEquivalent, smsSent: data.smsSent === true });
      setPassword("");
    } catch {
      setSubmitState({ phase: "error", message: "ارتباط با سرور برقرار نشد. اتصال اینترنت را بررسی کنید." });
    }
  }
  const inputClass = "tabular w-full rounded-xl border-2 border-ink/15 bg-white/70 px-4 py-3 text-lg font-semibold outline-none focus:border-gold disabled:opacity-50";
  return (
    <section className="w-full rounded-3xl bg-paper p-6 text-ink shadow-ticket sm:p-8">
      <div className="mb-6 flex items-center justify-between border-b-2 border-dashed border-ink/15 pb-4">
        <div><h2 className="text-lg font-bold">{title}</h2><p className="text-xs text-ink/50">مسئول ثبت: {responsibleName}</p></div>
        {alreadySubmittedToday && <span className="rounded-full bg-open/15 px-3 py-1 text-xs font-semibold text-open">ثبت شده ✓</span>}
      </div>
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-2 gap-3">
          <div className="flex flex-col gap-2">
            <label htmlFor={`${location}-full`} className="text-sm font-semibold">پرس کامل</label>
            <input id={`${location}-full`} type="number" inputMode="numeric" min={0} max={1000} step={1} value={fullCount}
              disabled={disabled || submitState.phase === "submitting"} onChange={(e) => setFullCount(e.target.value)} className={inputClass} />
          </div>
          <div className="flex flex-col gap-2">
            <label htmlFor={`${location}-half`} className="text-sm font-semibold">نصف پرس</label>
            <input id={`${location}-half`} type="number" inputMode="numeric" min={0} max={1000} step={1} value={halfCount}
              disabled={disabled || submitState.phase === "submitting"} onChange={(e) => setHalfCount(e.target.value)} className={inputClass} />
          </div>
        </div>
        <p className="text-xs text-ink/55">جمع افراد: {Number.isFinite(full + half) ? full + half : 0} نفر · معادل پرس: {Number.isFinite(full + half / 2) ? full + half / 2 : 0}</p>
        <div className="flex flex-col gap-2">
          <label htmlFor={`${location}-password`} className="text-sm font-semibold">رمز مسئول این محل</label>
          <input id={`${location}-password`} type="password" autoComplete="current-password" value={password}
            disabled={disabled || submitState.phase === "submitting"} onChange={(e) => setPassword(e.target.value)}
            className="w-full rounded-xl border-2 border-ink/15 bg-white/70 px-4 py-3 text-lg outline-none focus:border-gold disabled:opacity-50"
            placeholder="رمز عبور را وارد کنید" />
        </div>
        <button type="button" onClick={() => void handleSubmit()} disabled={!canSubmit}
          className="w-full rounded-xl bg-gold py-3.5 font-bold text-ink hover:bg-gold-soft disabled:cursor-not-allowed disabled:bg-ink/15 disabled:text-ink/40">
          {submitState.phase === "submitting" ? "در حال ثبت..." : "ثبت تعداد غذا"}
        </button>
        {submitState.phase === "waiting" && <div className="rounded-xl border-2 border-gold bg-gold/10 p-4 text-sm leading-7">
          <p className="font-bold">اطلاعات این محل ثبت شد.</p><p className="text-ink/65">منتظر ثبت {submitState.waitingFor} هستیم؛ گزارش نهایی پس از تکمیل همه محل‌ها ارسال می‌شود.</p>
        </div>}
        {submitState.phase === "complete" && <div className="rounded-xl border-2 border-open bg-open/10 p-4 text-sm leading-7">
          <p className="font-bold text-open">هر سه محل ثبت شدند؛ {submitState.smsSent ? "گزارش پیامکی ارسال شد." : "گزارش در حال ارسال یا بررسی است."}</p>
          <p>جمع افراد: {submitState.totalPeople} · مجموع معادل پرس: {submitState.totalEquivalent}</p>
        </div>}
        {submitState.phase === "error" && <div role="alert" className="rounded-xl border-2 border-closed bg-closed/10 p-4 text-sm leading-7 text-closed">{submitState.message}</div>}
      </div>
    </section>
  );
}

export default function Page() {
  const [status, setStatus] = useState(() => getOrderWindowStatus());
  const [dayStatus, setDayStatus] = useState<DayStatus | null>(null);
  const [meal, setMeal] = useState<MealInfo | null>(null);
  const [mealFor, setMealFor] = useState<"today" | "tomorrow">("today");
  useEffect(() => {
    const id = setInterval(() => setStatus(getOrderWindowStatus()), 30_000);
    return () => clearInterval(id);
  }, []);
  useEffect(() => {
    let cancelled = false;
    Promise.all([fetch("/api/status").then((r) => r.json()), fetch("/api/meal").then((r) => r.json())])
      .then(([s, m]) => { if (!cancelled) { setDayStatus(s); setMeal(m.meal ?? null); setMealFor(m.mealFor === "tomorrow" ? "tomorrow" : "today"); } })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);
  return (
    <main className="mx-auto flex min-h-screen max-w-2xl flex-col items-center gap-8 px-5 py-12">
      <header className="flex w-full flex-col items-center gap-4 text-center">
        <Image src="/logo.png" alt="بنیتاگلد" width={300} height={190} priority className="h-auto w-80 sm:w-[26rem]" />
        <span className={`status-stamp mb-4 ${status.isOpen ? "text-open" : "text-closed"}`} aria-live="polite">
          <span className={`h-2.5 w-2.5 rounded-full ${status.isOpen ? "bg-open" : "bg-closed"}`} />
          {status.isHoliday ? `امروز ${status.holidayName} است` : status.isOpen ? "ثبت سفارش: باز است" : "ثبت سفارش: بسته است"}
        </span>
        <h1 className="text-3xl font-extrabold text-gold sm:text-4xl">برنامه غذایی روزانه بنیتاگلد</h1>
        <p className="max-w-md text-sm leading-7 text-ink/65">مسئول هر محل، تعداد پرس کامل و نصف را برای تمام افراد همان محل ثبت می‌کند.</p>
        {meal ? <div className="w-full rounded-2xl border-2 border-gold bg-paper p-5 text-center shadow-ticket">
          <p className="mb-1 text-xs font-bold text-ink/55">{mealFor === "tomorrow" ? "غذای فردا" : "غذای امروز"}</p><p className="text-xl font-extrabold text-ink">{meal.name}</p>
        </div> : <div className="w-full rounded-2xl bg-paper/80 p-4 text-sm text-ink/55">{mealFor === "tomorrow" ? "هنوز غذای فردا اعلام نشده است." : "هنوز غذایی برای امروز اعلام نشده است."}</div>}
        <p className="text-xs text-ink/50">{status.message}</p>
      </header>
      <LocationCard location="gallery" title="تعداد غذای گالری بنیتا گلد" responsibleName="جناب آقای مراثی"
        disabled={!status.isOpen} alreadySubmittedToday={dayStatus?.gallerySubmitted ?? false} />
      <LocationCard location="office" title="تعداد غذای دفتر حکیم بنیتا گلد" responsibleName="سرکار خانم گنجوی"
        disabled={!status.isOpen} alreadySubmittedToday={dayStatus?.officeSubmitted ?? false} />
      <LocationCard location="marketing" title="تعداد غذای دفتر دیجیتال مارکتینگ حکیم بنیتا گلد" responsibleName="جناب آقای فقیهی"
        disabled={!status.isOpen} alreadySubmittedToday={dayStatus?.marketingSubmitted ?? false} />
      <footer className="flex flex-col items-center gap-2 text-xs text-ink/35"><span>آخرین به‌روزرسانی وضعیت: {formatTehranTimestamp()}</span><a href="/admin" className="text-gold underline underline-offset-4">ورود مدیر برای ثبت غذای فردا</a></footer>
    </main>
  );
}
