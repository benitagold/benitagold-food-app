"use client";
import Image from "next/image";
import { useEffect, useState } from "react";
import { formatTehranTimestamp } from "@/lib/time-window";

type OrderChoice = "full" | "half" | "none";
interface MealInfo { name: string; updatedAt: string; }
interface OrderStatus {
  isOpen: boolean; mealRegistered: boolean; message: string; totalOrders: number;
  fullCount: number; halfCount: number; noMealCount: number;
}
const initialStatus: OrderStatus = {
  isOpen: false, mealRegistered: false, message: "در حال بررسی وضعیت سفارش...", totalOrders: 0,
  fullCount: 0, halfCount: 0, noMealCount: 0,
};
export default function Page() {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [choice, setChoice] = useState<OrderChoice>("full");
  const [status, setStatus] = useState<OrderStatus>(initialStatus);
  const [meal, setMeal] = useState<MealInfo | null>(null);
  const [mealFor, setMealFor] = useState<"today" | "tomorrow">("today");
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  async function refresh() {
    try {
      const [s, m] = await Promise.all([
        fetch("/api/status", { cache: "no-store" }).then((r) => r.json()),
        fetch("/api/meal", { cache: "no-store" }).then((r) => r.json()),
      ]);
      if (s.ok) setStatus(s);
      else setStatus({ ...initialStatus, message: s.error ?? "وضعیت سفارش قابل دریافت نیست." });
      setMeal(m.meal ?? null);
      setMealFor(m.mealFor === "tomorrow" ? "tomorrow" : "today");
    } catch {
      setStatus({ ...initialStatus, message: "ارتباط با سامانه برقرار نشد؛ صفحه را تازه‌سازی کنید." });
    }
  }
  useEffect(() => {
    void refresh();
    const id = setInterval(() => void refresh(), 30_000);
    return () => clearInterval(id);
  }, []);

  async function submit() {
    if (!status.isOpen || !name.trim() || !phone.trim() || busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      const response = await fetch("/api/submit-order", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, phone, choice }),
      });
      const data = await response.json();
      if (!response.ok || !data.ok) {
        setFeedback({ ok: false, text: data.error ?? "ثبت سفارش انجام نشد." });
      } else {
        const choiceText = choice === "full" ? "یک پرس کامل" : choice === "half" ? "نصف پرس" : "غذا نمی‌خواهم";
        setFeedback({ ok: true, text: `انتخاب شما ثبت شد: ${choiceText}. با همین شماره تا ساعت ۹ صبح می‌توانید انتخاب خود را تغییر دهید.` });
        await refresh();
      }
    } catch {
      setFeedback({ ok: false, text: "ارتباط با سرور برقرار نشد. دوباره تلاش کنید." });
    } finally { setBusy(false); }
  }

  const inputClass = "w-full rounded-xl border-2 border-ink/15 bg-white px-4 py-3 text-base outline-none focus:border-gold";
  const choices: { value: OrderChoice; title: string; description: string }[] = [
    { value: "full", title: "یک پرس کامل", description: "برای خودم یک پرس کامل" },
    { value: "half", title: "نصف پرس", description: "برای خودم نصف پرس" },
    { value: "none", title: "غذا نمی‌خواهم", description: "برای این روز غذا سفارش نمی‌دهم" },
  ];
  return (
    <main className="mx-auto flex min-h-screen max-w-2xl flex-col items-center gap-7 px-5 py-10">
      <header className="flex w-full flex-col items-center gap-4 text-center">
        <Image src="/logo.png" alt="بنیتاگلد" width={300} height={190} priority className="h-auto w-80 sm:w-[26rem]" />
        <h1 className="text-3xl font-extrabold text-gold sm:text-4xl">برنامه غذایی روزانه بنیتاگلد</h1>
        <span className={`status-stamp ${status.isOpen ? "text-open" : "text-closed"}`}>
          <span className={`h-2.5 w-2.5 rounded-full ${status.isOpen ? "bg-open" : "bg-closed"}`} />
          {status.isOpen ? "ثبت سفارش: باز است" : "ثبت سفارش: بسته است"}
        </span>
        {meal ? (
          <div className="w-full rounded-2xl border-2 border-gold bg-paper p-5 text-center shadow-ticket">
            <p className="mb-1 text-xs font-bold text-ink/55">{mealFor === "tomorrow" ? "غذای فردا" : "غذای امروز"}</p>
            <p className="text-xl font-extrabold text-ink">{meal.name}</p>
          </div>
        ) : (
          <div className="w-full rounded-2xl bg-paper p-4 text-sm text-ink/60">
            هنوز نام غذا توسط مدیر ثبت نشده است.
          </div>
        )}
        <p className="max-w-lg text-sm leading-7 text-ink/65">{status.message}</p>
      </header>

      <section className="w-full rounded-3xl bg-paper p-6 text-ink shadow-ticket sm:p-8">
        <h2 className="mb-2 text-xl font-extrabold">ثبت غذای شخصی</h2>
        <p className="mb-6 text-sm leading-7 text-ink/60">هر نفر فقط اطلاعات و انتخاب غذای خودش را وارد کند. رمز یا کد تأیید لازم نیست.</p>
        <div className="mb-4 flex flex-col gap-2">
          <label htmlFor="employee-name" className="text-sm font-semibold">نام و نام خانوادگی</label>
          <input id="employee-name" autoComplete="name" maxLength={60} value={name}
            onChange={(e) => { setName(e.target.value); setFeedback(null); }}
            disabled={!status.isOpen || busy} className={inputClass} placeholder="نام خود را وارد کنید" />
        </div>
        <div className="mb-6 flex flex-col gap-2">
          <label htmlFor="employee-phone" className="text-sm font-semibold">شماره موبایل</label>
          <input id="employee-phone" type="tel" inputMode="tel" autoComplete="tel" maxLength={16} value={phone}
            onChange={(e) => { setPhone(e.target.value); setFeedback(null); }}
            disabled={!status.isOpen || busy} className={inputClass} placeholder="مثلاً 09123456789" />
        </div>
        <fieldset disabled={!status.isOpen || busy} className="mb-6 flex flex-col gap-3">
          <legend className="mb-3 text-sm font-semibold">انتخاب غذای من</legend>
          {choices.map((item) => (
            <label key={item.value} className={`flex cursor-pointer items-center gap-3 rounded-2xl border-2 p-4 transition ${choice === item.value ? "border-gold bg-gold/10" : "border-ink/10 bg-white"} disabled:opacity-50`}>
              <input type="radio" name="meal-choice" value={item.value} checked={choice === item.value}
                onChange={() => { setChoice(item.value); setFeedback(null); }} className="h-4 w-4 accent-amber-600" />
              <span className="flex flex-col gap-1">
                <span className="font-bold">{item.title}</span>
                <span className="text-xs text-ink/55">{item.description}</span>
              </span>
            </label>
          ))}
        </fieldset>
        <button type="button" onClick={() => void submit()} disabled={!status.isOpen || busy || !name.trim() || !phone.trim()}
          className="w-full rounded-xl bg-gold py-3.5 font-bold text-ink hover:bg-gold-soft disabled:cursor-not-allowed disabled:bg-ink/15 disabled:text-ink/40">
          {busy ? "در حال ثبت..." : "ثبت انتخاب غذای من"}
        </button>
        {feedback && <div role="status" className={`mt-4 rounded-xl p-4 text-sm leading-7 ${feedback.ok ? "bg-open/10 text-open" : "bg-closed/10 text-closed"}`}>{feedback.text}</div>}
      </section>

      <section className="w-full rounded-2xl border border-ink/10 bg-paper/70 p-5">
        <h2 className="mb-3 font-bold">وضعیت کلی سفارش‌ها</h2>
        <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
          <div><p className="text-ink/50">ثبت‌کنندگان</p><p className="text-xl font-bold">{status.totalOrders}</p></div>
          <div><p className="text-ink/50">پرس کامل</p><p className="text-xl font-bold">{status.fullCount}</p></div>
          <div><p className="text-ink/50">نصف پرس</p><p className="text-xl font-bold">{status.halfCount}</p></div>
          <div><p className="text-ink/50">غذا نمی‌خواهند</p><p className="text-xl font-bold">{status.noMealCount}</p></div>
        </div>
      </section>
      <footer className="flex flex-col items-center gap-2 text-xs text-ink/40">
        <span>مهلت سفارش تا ساعت ۹ صبح به وقت تهران</span>
        <span>آخرین به‌روزرسانی: {formatTehranTimestamp()}</span>
        <a href="/admin" className="text-gold underline underline-offset-4">ورود مدیر برای ثبت غذای فردا</a>
      </footer>
    </main>
  );
}
