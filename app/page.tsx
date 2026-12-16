"use client";
import Image from "next/image";
import { useEffect, useState } from "react";
import { formatTehranTimestamp } from "@/lib/time-window";

type OrderChoice = "full" | "half" | "none";
type AuthMode = "otp" | "employee";
interface MealInfo { name: string; updatedAt: string; }
interface OrderStatus {
  isOpen: boolean; mealRegistered: boolean; message: string; totalOrders: number;
  fullCount: number; halfCount: number; noMealCount: number;
}
interface UserInfo { name: string; phone: string; }
const initialStatus: OrderStatus = {
  isOpen: false, mealRegistered: false, message: "در حال بررسی وضعیت سفارش...",
  totalOrders: 0, fullCount: 0, halfCount: 0, noMealCount: 0,
};
const choices: { value: OrderChoice; title: string; description: string }[] = [
  { value: "full", title: "یک پرس کامل", description: "برای خودم یک پرس کامل" },
  { value: "half", title: "نصف پرس", description: "برای خودم نصف پرس" },
  { value: "none", title: "غذا نمی‌خواهم", description: "برای این روز غذا سفارش نمی‌دهم" },
];
const inputClass = "w-full rounded-xl border-2 border-ink/15 bg-white px-4 py-3 text-base outline-none focus:border-gold";

export default function Page() {
  const [mode, setMode] = useState<AuthMode | null>(null);
  const [configError, setConfigError] = useState("");
  const [authLoading, setAuthLoading] = useState(true);
  const [user, setUser] = useState<UserInfo | null>(null);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [otpRequested, setOtpRequested] = useState(false);
  const [choice, setChoice] = useState<OrderChoice>("full");
  const [currentChoice, setCurrentChoice] = useState<OrderChoice | null>(null);
  const [status, setStatus] = useState<OrderStatus>(initialStatus);
  const [meal, setMeal] = useState<MealInfo | null>(null);
  const [mealFor, setMealFor] = useState<"today" | "tomorrow">("today");
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  async function refresh() {
    try {
      const [s, m, session] = await Promise.all([
        fetch("/api/status", { cache: "no-store" }).then((r) => r.json()),
        fetch("/api/meal", { cache: "no-store" }).then((r) => r.json()),
        fetch("/api/auth/session", { cache: "no-store" }).then((r) => r.json()),
      ]);
      if (s.ok) setStatus(s);
      else setStatus({ ...initialStatus, message: s.error ?? "وضعیت سفارش قابل دریافت نیست." });
      setMeal(m.meal ?? null);
      setMealFor(m.mealFor === "tomorrow" ? "tomorrow" : "today");
      if (session.authenticated && session.user) {
        setUser(session.user);
        const personal = await fetch("/api/my-order", { cache: "no-store" }).then((r) => r.json());
        if (personal.ok) {
          const saved = personal.choice as OrderChoice | null;
          setCurrentChoice(saved);
          if (saved) setChoice(saved);
        }
      } else {
        setUser(null);
        setCurrentChoice(null);
      }
    } catch {
      setStatus({ ...initialStatus, message: "ارتباط با سامانه برقرار نشد؛ صفحه را تازه‌سازی کنید." });
    }
  }

  useEffect(() => {
    let alive = true;
    async function initialize() {
      try {
        const config = await fetch("/api/auth/config", { cache: "no-store" }).then((r) => r.json());
        if (!alive) return;
        if (config.ok && (config.mode === "otp" || config.mode === "employee")) setMode(config.mode);
        else setConfigError(config.error ?? "روش ورود کارکنان تنظیم نشده است.");
        await refresh();
      } catch {
        if (alive) setConfigError("تنظیمات ورود از سرور دریافت نشد.");
      } finally {
        if (alive) setAuthLoading(false);
      }
    }
    void initialize();
    const id = setInterval(() => { if (alive) void refresh(); }, 30_000);
    return () => { alive = false; clearInterval(id); };
  }, []);

  async function requestOtp() {
    if (!phone.trim() || busy) return;
    setBusy(true); setFeedback(null);
    try {
      const response = await fetch("/api/auth/request-otp", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone }),
      });
      const data = await response.json();
      if (!response.ok || !data.ok) setFeedback({ ok: false, text: data.error ?? "درخواست کد ناموفق بود." });
      else {
        setOtpRequested(true);
        setFeedback({ ok: true, text: "اگر شماره شما در فهرست کارکنان فعال باشد، کد ورود برایتان ارسال می‌شود." });
      }
    } catch {
      setFeedback({ ok: false, text: "ارتباط با سرور برقرار نشد." });
    } finally { setBusy(false); }
  }

  async function verifyOtp() {
    if (!phone.trim() || !code.trim() || busy) return;
    setBusy(true); setFeedback(null);
    try {
      const response = await fetch("/api/auth/verify-otp", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone, code }),
      });
      const data = await response.json();
      if (!response.ok || !data.ok) setFeedback({ ok: false, text: data.error ?? "ورود انجام نشد." });
      else {
        setUser(data.user);
        setCode("");
        setFeedback({ ok: true, text: "ورود با موفقیت انجام شد." });
        await refresh();
      }
    } catch {
      setFeedback({ ok: false, text: "ارتباط با سرور برقرار نشد." });
    } finally { setBusy(false); }
  }

  async function employeeLogin() {
    if (!username.trim() || !password || busy) return;
    setBusy(true); setFeedback(null);
    try {
      const response = await fetch("/api/auth/login", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
      });
      const data = await response.json();
      if (!response.ok || !data.ok) setFeedback({ ok: false, text: data.error ?? "ورود انجام نشد." });
      else {
        setUser(data.user);
        setPassword("");
        setFeedback({ ok: true, text: "ورود با موفقیت انجام شد." });
        await refresh();
      }
    } catch {
      setFeedback({ ok: false, text: "ارتباط با سرور برقرار نشد." });
    } finally { setBusy(false); }
  }

  async function logout() {
    setBusy(true);
    try {
      await fetch("/api/auth/logout", { method: "POST" });
      setUser(null); setCurrentChoice(null); setChoice("full");
      setFeedback({ ok: true, text: "از حساب کاربری خارج شدید." });
    } finally { setBusy(false); }
  }

  async function submit() {
    if (!status.isOpen || !user || busy) return;
    setBusy(true); setFeedback(null);
    try {
      const response = await fetch("/api/submit-order", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ choice }),
      });
      const data = await response.json();
      if (!response.ok || !data.ok) {
        setFeedback({ ok: false, text: data.error ?? "ثبت سفارش انجام نشد." });
      } else {
        setCurrentChoice(choice);
        const choiceText = choice === "full" ? "یک پرس کامل" : choice === "half" ? "نصف پرس" : "غذا نمی‌خواهم";
        const confirmationText = data.unchanged
          ? `انتخاب شما از قبل ثبت شده بود: ${choiceText}.`
          : data.smsSent
            ? `انتخاب شما ثبت شد: ${choiceText}. پیامک تأیید تغییر برای مدیر ارسال شد. تا ساعت ۹ صبح می‌توانید آن را تغییر دهید.`
            : `انتخاب شما ثبت شد: ${choiceText}. توجه: ${data.warning ?? "ارسال پیامک تأیید به مدیر انجام نشد."}`;
        setFeedback({ ok: true, text: confirmationText });
        await refresh();
      }
    } catch {
      setFeedback({ ok: false, text: "ارتباط با سرور برقرار نشد. دوباره تلاش کنید." });
    } finally { setBusy(false); }
  }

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
          <div className="w-full rounded-2xl bg-paper p-4 text-sm text-ink/60">هنوز نام غذا توسط مدیر ثبت نشده است.</div>
        )}
        <p className="max-w-lg text-sm leading-7 text-ink/65">{status.message}</p>
      </header>

      {authLoading ? (
        <section className="w-full rounded-3xl bg-paper p-7 text-center text-sm text-ink/60 shadow-ticket">در حال بررسی ورود شما...</section>
      ) : !user ? (
        <section className="w-full rounded-3xl bg-paper p-6 text-ink shadow-ticket sm:p-8">
          <h2 className="mb-2 text-xl font-extrabold">ورود کارکنان</h2>
          <p className="mb-6 text-sm leading-7 text-ink/60">برای ثبت یا تغییر سفارش، ابتدا با حساب شخصی خود وارد شوید.</p>
          {configError ? (
            <p className="rounded-xl bg-closed/10 p-4 text-sm leading-7 text-closed">{configError}</p>
          ) : mode === "employee" ? (
            <>
              <label htmlFor="username" className="mb-2 block text-sm font-semibold">نام کاربری</label>
              <input id="username" autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)}
                className={`${inputClass} mb-4`} placeholder="نام کاربری پرسنلی" disabled={busy} />
              <label htmlFor="password" className="mb-2 block text-sm font-semibold">رمز عبور</label>
              <input id="password" type="password" autoComplete="current-password" value={password}
                onChange={(e) => setPassword(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void employeeLogin(); }}
                className={`${inputClass} mb-5`} placeholder="رمز عبور" disabled={busy} />
              <button onClick={() => void employeeLogin()} disabled={busy || !username.trim() || !password}
                className="w-full rounded-xl bg-gold py-3.5 font-bold text-ink disabled:opacity-50">
                {busy ? "در حال ورود..." : "ورود به حساب شخصی"}
              </button>
            </>
          ) : mode === "otp" ? (
            <>
              <label htmlFor="phone" className="mb-2 block text-sm font-semibold">شماره موبایل ثبت‌شده</label>
              <input id="phone" type="tel" inputMode="tel" autoComplete="tel" maxLength={16} value={phone}
                onChange={(e) => { setPhone(e.target.value); setOtpRequested(false); setCode(""); }}
                className={`${inputClass} mb-4`} placeholder="مثلاً 09123456789" disabled={busy} />
              {!otpRequested ? (
                <button onClick={() => void requestOtp()} disabled={busy || !phone.trim()}
                  className="w-full rounded-xl bg-gold py-3.5 font-bold text-ink disabled:opacity-50">
                  {busy ? "در حال ارسال..." : "دریافت کد ورود"}
                </button>
              ) : (
                <>
                  <label htmlFor="otp-code" className="mb-2 block text-sm font-semibold">کد شش‌رقمی پیامک‌شده</label>
                  <input id="otp-code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code}
                    onChange={(e) => setCode(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void verifyOtp(); }}
                    className={`${inputClass} mb-4`} placeholder="کد ورود" disabled={busy} />
                  <button onClick={() => void verifyOtp()} disabled={busy || code.trim().length !== 6}
                    className="w-full rounded-xl bg-gold py-3.5 font-bold text-ink disabled:opacity-50">
                    {busy ? "در حال بررسی..." : "تأیید کد و ورود"}
                  </button>
                </>
              )}
            </>
          ) : null}
          {feedback && <p role="status" className={`mt-4 rounded-xl p-4 text-sm leading-7 ${feedback.ok ? "bg-open/10 text-open" : "bg-closed/10 text-closed"}`}>{feedback.text}</p>}
        </section>
      ) : (
        <section className="w-full rounded-3xl bg-paper p-6 text-ink shadow-ticket sm:p-8">
          <div className="mb-6 flex items-center justify-between gap-3">
            <div>
              <p className="text-xs font-bold text-ink/50">کارت شخصی کارمند</p>
              <h2 className="text-xl font-extrabold">{user.name}</h2>
              <p className="text-sm text-ink/55" dir="ltr">{user.phone}</p>
            </div>
            <button onClick={() => void logout()} disabled={busy} className="rounded-lg border border-ink/15 px-3 py-2 text-xs font-bold text-ink/70">خروج</button>
          </div>
          <div className="mb-5 rounded-xl border border-ink/10 bg-white p-4 text-sm">
            {currentChoice ? (
              <p>انتخاب ثبت‌شده شما: <strong>{choices.find((x) => x.value === currentChoice)?.title}</strong></p>
            ) : <p className="text-ink/60">هنوز برای این روز انتخابی ثبت نکرده‌اید.</p>}
          </div>
          <fieldset disabled={!status.isOpen || busy} className="mb-6 flex flex-col gap-3">
            <legend className="mb-3 text-sm font-semibold">انتخاب غذای من</legend>
            {choices.map((item) => (
              <label key={item.value} className={`flex cursor-pointer items-center gap-3 rounded-2xl border-2 p-4 transition ${choice === item.value ? "border-gold bg-gold/10" : "border-ink/10 bg-white"}`}>
                <input type="radio" name="meal-choice" value={item.value} checked={choice === item.value}
                  onChange={() => { setChoice(item.value); setFeedback(null); }} className="h-4 w-4 accent-amber-600" />
                <span className="flex flex-col gap-1">
                  <span className="font-bold">{item.title}</span>
                  <span className="text-xs text-ink/55">{item.description}</span>
                </span>
              </label>
            ))}
          </fieldset>
          <button type="button" onClick={() => void submit()} disabled={!status.isOpen || busy}
            className="w-full rounded-xl bg-gold py-3.5 font-bold text-ink hover:bg-gold-soft disabled:cursor-not-allowed disabled:bg-ink/15 disabled:text-ink/40">
            {busy ? "در حال ثبت..." : currentChoice ? "ذخیره تغییر انتخاب" : "ثبت انتخاب غذای من"}
          </button>
          {feedback && <div role="status" className={`mt-4 rounded-xl p-4 text-sm leading-7 ${feedback.ok ? "bg-open/10 text-open" : "bg-closed/10 text-closed"}`}>{feedback.text}</div>}
        </section>
      )}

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
