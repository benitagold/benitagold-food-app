"use client";
import { useRef, useState } from "react";

type HistoryRow = {
  dateKey: string;
  mealName: string | null;
  archived: boolean;
  total: number;
  full: number;
  half: number;
  none: number;
  equivalentPortions: number;
  orders: Array<{ name: string; phone: string; choice: "full" | "half" | "none"; updatedAt: string }>;
};

export default function AdminPage() {
  const [password, setPassword] = useState("");
  const [mealName, setMealName] = useState("");
  const [busy, setBusy] = useState(false);
  const [smsTestBusy, setSmsTestBusy] = useState(false);
  const [smsTestMessage, setSmsTestMessage] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [smsLiveTestBusy, setSmsLiveTestBusy] = useState(false);
  const [smsLiveTestMessage, setSmsLiveTestMessage] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [message, setMessage] = useState<{ tone: "success" | "warning" | "error"; text: string } | null>(null);
  const [history, setHistory] = useState<HistoryRow[]>([]);
  const [historyBusy, setHistoryBusy] = useState(false);
  const [historyError, setHistoryError] = useState("");
  const requestIdRef = useRef<string | null>(null);
  async function save() {
    if (!password || !mealName.trim() || busy) return;
    setBusy(true); setMessage(null);
    const idempotencyKey =
      requestIdRef.current ??
      (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2)}`);
    requestIdRef.current = idempotencyKey;
    try {
      const response = await fetch("/api/admin/meal", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password, mealName: mealName.trim(), idempotencyKey }),
      });
      const data = await response.json();
      if (!response.ok || !data.ok) {
        // Keep the key while the server says this exact request is still
        // pending. Other responses are definitive and may start a new action.
        if (response.status !== 409) requestIdRef.current = null;
        setMessage({ tone: "error", text: data.error ?? "ذخیره غذا ناموفق بود." });
      } else if (data.smsSent === true) {
        requestIdRef.current = null;
        setMessage({ tone: "success", text: `غذای فردا ثبت شد و پیامک تأیید ارسال شد: ${data.mealName}` });
        setMealName("");
      } else if (data.noChange === true) {
        requestIdRef.current = null;
        setMessage({ tone: "success", text: "این غذا از قبل ثبت شده بود و تغییری نداشت؛ پیامک تازه‌ای ارسال نشد." });
      } else {
        requestIdRef.current = null;
        setMessage({
          tone: "warning",
          text: data.warning ?? "غذا ذخیره شد، اما ارسال پیامک تأیید ناموفق بود. برای تلاش دوباره، ثبت را مجدداً انجام دهید.",
        });
      }
    } catch {
      setMessage({ tone: "error", text: "ارتباط با سرور برقرار نشد. وضعیت ذخیره را بررسی کنید." });
    } finally { setBusy(false); }
  }
  async function testSmsSimulation() {
    if (!password || smsTestBusy) return;
    setSmsTestBusy(true);
    setSmsTestMessage(null);
    try {
      const response = await fetch("/api/admin/test-sms", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
      const data = await response.json();
      if (!response.ok || !data.ok) {
        setSmsTestMessage({ tone: "error", text: data.error ?? "تست شبیه‌سازی پیامک ناموفق بود." });
      } else {
        setSmsTestMessage({
          tone: "success",
          text: "شبیه‌سازی موفق بود؛ هیچ پیامکی ارسال نشد و هیچ درخواستی به پنل پیامک نرفت.",
        });
      }
    } catch {
      setSmsTestMessage({ tone: "error", text: "ارتباط با سرور برقرار نشد. دوباره تلاش کنید." });
    } finally {
      setSmsTestBusy(false);
    }
  }

  async function testSmsLive() {
    if (!password || smsLiveTestBusy) return;
    const confirmed = window.confirm(
      "این اقدام فقط یک بار در کل این نسخه آزمایشی، یک پیامک واقعی به شماره مدیرِ ثبت‌شده در تنظیمات سرور می‌فرستد و ممکن است از اعتبار پنل کم کند. ادامه می‌دهید؟"
    );
    if (!confirmed) return;

    setSmsLiveTestBusy(true);
    setSmsLiveTestMessage(null);
    try {
      const response = await fetch("/api/admin/test-sms/live", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
      const data = await response.json();
      if (!response.ok || !data.ok) {
        setSmsLiveTestMessage({ tone: "error", text: data.error ?? "ارسال آزمایشی پیامک ناموفق بود." });
      } else {
        setSmsLiveTestMessage({
          tone: "success",
          text: "درخواست ارسال توسط پنل پیامک پذیرفته شد. گوشی مقصد را برای دریافت پیامک بررسی کنید.",
        });
      }
    } catch {
      setSmsLiveTestMessage({ tone: "error", text: "پاسخ سرور دریافت نشد؛ برای جلوگیری از ارسال تکراری، دوباره کلیک نکنید و ابتدا گزارش را بررسی کنید." });
    } finally {
      setSmsLiveTestBusy(false);
    }
  }

  async function loadHistory() {
    if (!password || historyBusy) return;
    setHistoryBusy(true);
    setHistoryError("");
    try {
      const response = await fetch("/api/admin/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
      const data = await response.json();
      if (!response.ok || !data.ok) throw new Error(data.error ?? "دریافت سوابق ناموفق بود.");
      setHistory(data.history ?? []);
    } catch (error) {
      setHistoryError(error instanceof Error ? error.message : "سوابق سفارش‌ها دریافت نشد.");
    } finally {
      setHistoryBusy(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-xl flex-col justify-center px-5 py-12">
      <section className="rounded-3xl bg-paper p-6 text-ink shadow-ticket sm:p-8">
        <p className="mb-2 text-sm font-bold text-gold">BENITA GOLD · MANAGER</p>
        <h1 className="mb-2 text-2xl font-extrabold">مدیریت غذای فردا</h1>
        <p className="mb-6 text-sm leading-7 text-ink/60">
          هر روز از ساعت ۱۸ تا ۲۴ به وقت تهران، نام غذای روز بعد را ثبت کنید.
        </p>
        <label className="mb-2 block text-sm font-semibold" htmlFor="manager-password">رمز مدیر</label>
        <input id="manager-password" type="password" autoComplete="current-password" value={password}
          onChange={(e) => setPassword(e.target.value)} className="mb-4 w-full rounded-xl border-2 border-ink/15 bg-white px-4 py-3 outline-none focus:border-gold" />
        <label className="mb-2 block text-sm font-semibold" htmlFor="meal-name">نام غذای فردا</label>
        <input id="meal-name" value={mealName} maxLength={100} onChange={(e) => {
          setMealName(e.target.value);
          requestIdRef.current = null;
        }}
          onKeyDown={(e) => { if (e.key === "Enter") void save(); }}
          placeholder="مثلاً زرشک‌پلو با مرغ" className="mb-5 w-full rounded-xl border-2 border-ink/15 bg-white px-4 py-3 outline-none focus:border-gold" />
        <button onClick={() => void save()} disabled={busy || !password || !mealName.trim()}
          className="w-full rounded-xl bg-gold py-3 font-bold text-ink disabled:opacity-50">
          {busy ? "در حال ذخیره..." : "ثبت غذای فردا"}
        </button>
        {process.env.NEXT_PUBLIC_SMS_SIMULATION_ENABLED === "true" && (
          <div className="mt-4">
            <button onClick={() => void testSmsSimulation()} disabled={smsTestBusy || !password}
              className="w-full rounded-xl border-2 border-gold bg-white py-3 font-bold text-ink disabled:opacity-50">
              {smsTestBusy ? "در حال آزمایش..." : "🧪 تست شبیه‌سازی پیامک (بدون ارسال واقعی)"}
            </button>
            {smsTestMessage && (
              <p role="status" className={`mt-3 rounded-xl p-3 text-sm leading-7 ${smsTestMessage.tone === "success" ? "bg-open/10 text-open" : "bg-closed/10 text-closed"}`}>
                {smsTestMessage.text}
              </p>
            )}
          </div>
        )}
        {process.env.NEXT_PUBLIC_SMS_LIVE_TEST_ENABLED === "true" && (
          <div className="mt-4 rounded-xl border-2 border-closed/30 bg-white p-3">
            <p className="mb-2 text-sm font-bold text-closed">تست واقعی · فقط یک پیامک</p>
            <p className="mb-3 text-xs leading-6 text-ink/65">
              پیامک واقعی فقط به شماره مدیرِ ذخیره‌شده در سرور ارسال می‌شود و ممکن است از اعتبار پنل کم کند. این تست فقط یک تلاش دارد.
            </p>
            <button onClick={() => void testSmsLive()} disabled={smsLiveTestBusy || !password}
              className="w-full rounded-xl bg-closed py-3 font-bold text-white disabled:opacity-50">
              {smsLiveTestBusy ? "در حال ارسال درخواست..." : "📨 ارسال یک پیامک واقعی آزمایشی"}
            </button>
            {smsLiveTestMessage && (
              <p role="status" className={`mt-3 rounded-xl p-3 text-sm leading-7 ${smsLiveTestMessage.tone === "success" ? "bg-open/10 text-open" : "bg-closed/10 text-closed"}`}>
                {smsLiveTestMessage.text}
              </p>
            )}
          </div>
        )}
        {message && <p role="status" className={`mt-4 rounded-xl p-3 text-sm leading-7 ${
          message.tone === "success"
            ? "bg-open/10 text-open"
            : message.tone === "warning"
              ? "bg-gold/15 text-ink"
              : "bg-closed/10 text-closed"
        }`}>{message.text}</p>}
        <div className="mt-5 flex flex-col items-center gap-2 text-xs">
          <a href="/admin/employees" className="text-gold underline underline-offset-4">مدیریت کارکنان و حساب‌های پرسنلی</a>
          <a href="/" className="text-ink/45 underline underline-offset-4">صفحه عمومی سفارش غذا</a>
        </div>
      </section>

      <section className="w-full rounded-3xl bg-paper p-6 text-ink shadow-ticket sm:p-8">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="mb-1 text-sm font-bold text-gold">ORDER HISTORY</p>
            <h2 className="text-xl font-extrabold">گزارش و سوابق سفارش کارکنان</h2>
            <p className="mt-1 text-xs text-ink/55">۳۰ روز دارای سابقه سفارش، همراه با جزئیات انتخاب هر کارمند</p>
          </div>
          <button onClick={() => void loadHistory()} disabled={!password || historyBusy}
            className="rounded-xl bg-gold px-4 py-3 text-sm font-bold disabled:opacity-50">
            {historyBusy ? "در حال دریافت..." : "دریافت گزارش‌ها"}
          </button>
        </div>
        {historyError && <p role="alert" className="mb-4 rounded-xl bg-closed/10 p-3 text-sm text-closed">{historyError}</p>}
        {history.length === 0 && !historyBusy ? (
          <p className="rounded-xl bg-white p-4 text-sm text-ink/55">برای نمایش سوابق، رمز مدیر را وارد و روی «دریافت گزارش‌ها» کلیک کنید.</p>
        ) : (
          <div className="flex flex-col gap-4">
            {history.map((row) => (
              <article key={row.dateKey} className="rounded-2xl border border-ink/10 bg-white p-4">
                <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h3 className="font-extrabold">{row.dateKey}</h3>
                    <p className="mt-1 text-sm text-ink/65">{row.mealName ?? "نام غذا در سابقه موجود نیست"}</p>
                  </div>
                  <span className="rounded-full bg-ink/5 px-3 py-1 text-xs">{row.archived ? "نهایی و بایگانی‌شده" : "در حال ثبت سفارش"}</span>
                </div>
                <div className="mb-3 grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
                  <div className="rounded-lg bg-paper p-2"><span className="block text-xs text-ink/55">کل افراد</span><strong>{row.total}</strong></div>
                  <div className="rounded-lg bg-paper p-2"><span className="block text-xs text-ink/55">پرس کامل</span><strong>{row.full}</strong></div>
                  <div className="rounded-lg bg-paper p-2"><span className="block text-xs text-ink/55">نصف پرس</span><strong>{row.half}</strong></div>
                  <div className="rounded-lg bg-paper p-2"><span className="block text-xs text-ink/55">بدون غذا</span><strong>{row.none}</strong></div>
                </div>
                <p className="mb-3 text-xs text-ink/55">معادل پرس کامل: {row.equivalentPortions.toLocaleString("fa-IR")}</p>
                {row.orders.length > 0 ? (
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[420px] text-right text-sm">
                      <thead><tr className="border-b border-ink/10 text-xs text-ink/55"><th className="py-2">کارمند</th><th className="py-2">شماره</th><th className="py-2">انتخاب</th></tr></thead>
                      <tbody>
                        {row.orders.map((order, index) => (
                          <tr key={order.phone + index} className="border-b border-ink/5 last:border-0">
                            <td className="py-2">{order.name}</td>
                            <td className="py-2" dir="ltr">{order.phone}</td>
                            <td className="py-2">{order.choice === "full" ? "پرس کامل" : order.choice === "half" ? "نصف پرس" : "بدون غذا"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : <p className="text-xs text-ink/50">سفارشی برای این روز ثبت نشده است.</p>}
              </article>
            ))}
          </div>
        )}
      </section>
    </main>
  );
}
