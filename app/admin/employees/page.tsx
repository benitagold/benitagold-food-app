"use client";
import { useState } from "react";

type Employee = { id: string; name: string; phone: string; username: string | null; active: boolean; createdAt: string };
type Mode = "otp" | "employee";
const inputClass = "w-full rounded-xl border-2 border-ink/15 bg-white px-4 py-3 outline-none focus:border-gold";
export default function EmployeeAdminPage() {
  const [managerPassword, setManagerPassword] = useState("");
  const [mode, setMode] = useState<Mode | null>(null);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [username, setUsername] = useState("");
  const [employeePassword, setEmployeePassword] = useState("");
  const [editingPhone, setEditingPhone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  async function call(action: string, extra: Record<string, unknown> = {}) {
    const response = await fetch("/api/admin/employees", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: managerPassword, action, ...extra }),
    });
    const data = await response.json();
    if (!response.ok || !data.ok) throw new Error(data.error ?? "عملیات انجام نشد.");
    if (data.mode) setMode(data.mode);
    if (data.employees) setEmployees(data.employees);
    return data;
  }
  async function load() {
    if (!managerPassword || busy) return;
    setBusy(true); setMessage(null);
    try { await call("list"); }
    catch (error) { setMessage({ ok: false, text: error instanceof Error ? error.message : "خطا در دریافت کارکنان." }); }
    finally { setBusy(false); }
  }
  async function create() {
    if (!managerPassword || !name.trim() || !phone.trim() || busy) return;
    setBusy(true); setMessage(null);
    try {
      await call("create", { name, phone, username, employeePassword });
      setName(""); setPhone(""); setUsername(""); setEmployeePassword("");
      await call("list");
      setMessage({ ok: true, text: "کارمند با موفقیت ثبت شد." });
    } catch (error) {
      setMessage({ ok: false, text: error instanceof Error ? error.message : "ثبت کارمند ناموفق بود." });
    } finally { setBusy(false); }
  }
  async function saveEdit() {
    if (!managerPassword || !editingPhone || !name.trim() || !phone.trim() || busy) return;
    setBusy(true); setMessage(null);
    try {
      await call("update", { oldPhone: editingPhone, name, phone, username, employeePassword });
      setEditingPhone(null); setName(""); setPhone(""); setUsername(""); setEmployeePassword("");
      await call("list");
      setMessage({ ok: true, text: "اطلاعات کارمند به‌روزرسانی شد." });
    } catch (error) {
      setMessage({ ok: false, text: error instanceof Error ? error.message : "ویرایش کارمند ناموفق بود." });
    } finally { setBusy(false); }
  }
  function beginEdit(employee: Employee) {
    setEditingPhone(employee.phone);
    setName(employee.name);
    setPhone(employee.phone);
    setUsername(employee.username ?? "");
    setEmployeePassword("");
    setMessage(null);
  }
  function cancelEdit() {
    setEditingPhone(null); setName(""); setPhone(""); setUsername(""); setEmployeePassword("");
  }

  async function toggle(employee: Employee) {
    if (busy) return;
    setBusy(true); setMessage(null);
    try {
      await call("set-active", { phone: employee.phone, active: !employee.active });
      await call("list");
      setMessage({ ok: true, text: employee.active ? "دسترسی کارمند غیرفعال شد." : "دسترسی کارمند فعال شد." });
    } catch (error) {
      setMessage({ ok: false, text: error instanceof Error ? error.message : "تغییر وضعیت ناموفق بود." });
    } finally { setBusy(false); }
  }


  return (
    <main className="mx-auto flex min-h-screen max-w-3xl flex-col gap-6 px-5 py-10">
      <section className="rounded-3xl bg-paper p-6 text-ink shadow-ticket sm:p-8">
        <p className="mb-2 text-sm font-bold text-gold">BENITA GOLD · EMPLOYEES</p>
        <h1 className="mb-2 text-2xl font-extrabold">مدیریت کارکنان</h1>
        <p className="mb-6 text-sm leading-7 text-ink/60">مدیر می‌تواند حساب بسازد، مشخصات و رمز را ویرایش کند و دسترسی افراد را فعال یا غیرفعال کند.</p>
        <label htmlFor="manager-password" className="mb-2 block text-sm font-semibold">رمز مدیر</label>
        <div className="mb-5 flex gap-2">
          <input id="manager-password" type="password" value={managerPassword} onChange={(e) => setManagerPassword(e.target.value)}
            className={inputClass} placeholder="رمز مدیر" />
          <button onClick={() => void load()} disabled={busy || !managerPassword} className="shrink-0 rounded-xl bg-gold px-5 font-bold disabled:opacity-50">نمایش</button>
        </div>
        {mode && <p className="mb-4 rounded-lg bg-white p-3 text-sm">روش ورود فعال: <strong>{mode === "otp" ? "کد پیامکی" : "نام کاربری و رمز پرسنلی"}</strong></p>}
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="employee-name" className="mb-2 block text-sm font-semibold">نام و نام خانوادگی</label>
            <input id="employee-name" value={name} onChange={(e) => setName(e.target.value)} className={inputClass} placeholder="نام کارمند" />
          </div>
          <div>
            <label htmlFor="employee-phone" className="mb-2 block text-sm font-semibold">شماره موبایل</label>
            <input id="employee-phone" value={phone} onChange={(e) => setPhone(e.target.value)} className={inputClass} placeholder="09123456789" />
          </div>
          {mode === "employee" && <>
            <div>
              <label htmlFor="employee-username" className="mb-2 block text-sm font-semibold">نام کاربری</label>
              <input id="employee-username" value={username} onChange={(e) => setUsername(e.target.value)} className={inputClass} placeholder="مثلاً ali.rezaei" />
            </div>
            <div>
              <label htmlFor="employee-password" className="mb-2 block text-sm font-semibold">رمز عبور جدید (اختیاری، حداقل ۱۰ نویسه)</label>
              <input id="employee-password" type="password" value={employeePassword} onChange={(e) => setEmployeePassword(e.target.value)} className={inputClass} placeholder="برای حفظ رمز قبلی خالی بگذارید" />
            </div>
          </>}
        </div>
        <div className="mt-5 flex gap-2">
          {editingPhone ? (
            <>
              <button onClick={() => void saveEdit()} disabled={busy || !managerPassword || !name.trim() || !phone.trim() || (mode === "employee" && !username.trim())}
                className="flex-1 rounded-xl bg-gold py-3 font-bold disabled:opacity-50">{busy ? "در حال ذخیره..." : "ذخیره تغییرات"}</button>
              <button onClick={cancelEdit} disabled={busy} className="rounded-xl border border-ink/15 px-4 py-3 font-bold">انصراف</button>
            </>
          ) : (
            <button onClick={() => void create()} disabled={busy || !managerPassword || !mode || !name.trim() || !phone.trim() || (mode === "employee" && (!username.trim() || !employeePassword))}
              className="w-full rounded-xl bg-gold py-3 font-bold disabled:opacity-50">{busy ? "در حال انجام..." : "ثبت کارمند جدید"}</button>
          )}
        </div>
        {message && <p role="status" className={`mt-4 rounded-xl p-3 text-sm ${message.ok ? "bg-open/10 text-open" : "bg-closed/10 text-closed"}`}>{message.text}</p>}
      </section>

      <section className="rounded-3xl bg-paper p-6 text-ink shadow-ticket">
        <h2 className="mb-4 text-xl font-extrabold">فهرست کارکنان</h2>
        {employees.length === 0 ? <p className="text-sm text-ink/55">هنوز فهرستی بارگذاری نشده است.</p> : (
          <div className="flex flex-col gap-3">
            {employees.map((employee) => (
              <div key={employee.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-ink/10 bg-white p-4">
                <div>
                  <p className="font-bold">{employee.name}</p>
                  <p className="text-sm text-ink/55" dir="ltr">{employee.phone}</p>
                  {employee.username && <p className="text-xs text-ink/45" dir="ltr">{employee.username}</p>}
                </div>
                <div className="flex items-center gap-2">
                  <span className={`text-xs font-bold ${employee.active ? "text-open" : "text-closed"}`}>{employee.active ? "فعال" : "غیرفعال"}</span>
                  <button onClick={() => beginEdit(employee)} disabled={busy} className="rounded-lg border border-ink/15 px-3 py-2 text-xs font-bold disabled:opacity-50">ویرایش</button>
                  <button onClick={() => void toggle(employee)} disabled={busy} className="rounded-lg border border-ink/15 px-3 py-2 text-xs font-bold disabled:opacity-50">
                    {employee.active ? "غیرفعال‌سازی" : "فعال‌سازی"}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
      <a href="/admin" className="text-center text-sm text-gold underline underline-offset-4">بازگشت به پنل مدیر</a>
    </main>
  );
}
