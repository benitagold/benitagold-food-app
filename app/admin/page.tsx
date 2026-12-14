"use client";
import { useState } from "react";

export default function AdminPage() {
  const [password, setPassword] = useState("");
  const [mealName, setMealName] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  async function save() {
    if (!password || !mealName.trim() || busy) return;
    setBusy(true); setMessage(null);
    try {
      const response = await fetch("/api/admin/meal", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password, mealName: mealName.trim() }),
      });
      const data = await response.json();
      if (!response.ok || !data.ok) {
        setMessage({ ok: false, text: data.error ?? "ذخیره غذا ناموفق بود." });
      } else {
        setMessage({ ok: true, text: `غذای فردا با موفقیت ثبت شد: ${data.mealName}` });
        setMealName("");
      }
    } catch {
      setMessage({ ok: false, text: "ارتباط با سرور برقرار نشد." });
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
        <input id="meal-name" value={mealName} maxLength={100} onChange={(e) => setMealName(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") void save(); }}
          placeholder="مثلاً زرشک‌پلو با مرغ" className="mb-5 w-full rounded-xl border-2 border-ink/15 bg-white px-4 py-3 outline-none focus:border-gold" />
        <button onClick={() => void save()} disabled={busy || !password || !mealName.trim()}
          className="w-full rounded-xl bg-gold py-3 font-bold text-ink disabled:opacity-50">
          {busy ? "در حال ذخیره..." : "ثبت غذای فردا"}
        </button>
        {message && <p role="status" className={`mt-4 rounded-xl p-3 text-sm leading-7 ${message.ok ? "bg-open/10 text-open" : "bg-closed/10 text-closed"}`}>{message.text}</p>}
        <p className="mt-5 text-center text-xs text-ink/45">صفحه عمومی ثبت غذا: /</p>
      </section>
    </main>
  );
}
