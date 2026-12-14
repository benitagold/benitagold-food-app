"use client";
import { useRef, useState } from "react";

export default function AdminPage() {
  const [password, setPassword] = useState("");
  const [mealName, setMealName] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "success" | "warning" | "error"; text: string } | null>(null);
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
    </main>
  );
}
