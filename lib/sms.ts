const SMS_ENDPOINT = "https://api.iranpayamak.com/ws/v1/sms/simple";
export interface SmsPayload { to: string; message: string; }
export interface SmsResult { ok: boolean; statusCode?: number; raw?: unknown; error?: string; }
function readEnvOrThrow(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable "${name}".`);
  return value;
}
interface IranPayamakResponse { status?: "success" | "error"; data?: number; messages?: string | string[] | Record<string, string | string[]> | null; }
function buildRequest(payload: SmsPayload): { url: string; init: RequestInit } {
  const body = { text: payload.message, line_number: readEnvOrThrow("IRANPAYAMAK_LINE_NUMBER"),
    recipients: [payload.to], number_format: "english", schedule: null };
  return { url: SMS_ENDPOINT, init: { method: "POST", headers: {
    "Content-Type": "application/json", Accept: "application/json", "Api-Key": readEnvOrThrow("IRANPAYAMAK_API_KEY"),
  }, body: JSON.stringify(body), signal: AbortSignal.timeout(10_000) } };
}
function flattenMessages(messages: IranPayamakResponse["messages"]): string | undefined {
  if (!messages) return undefined;
  if (typeof messages === "string") return messages;
  if (Array.isArray(messages)) return messages.join(" — ");
  return Object.entries(messages).map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(", ") : v}`).join(" | ");
}
export async function sendSms(payload: SmsPayload): Promise<SmsResult> {
  // This app's messaging integration is production-only. Block local and
  // Preview invocations centrally so no route can accidentally send live SMS.
  if (process.env.VERCEL_ENV !== "production") {
    return { ok: false, error: "ارسال پیامک فقط در محیط Production فعال است." };
  }

  try {
    const { url, init } = buildRequest(payload);
    const response = await fetch(url, init);
    let raw: IranPayamakResponse | undefined;
    try { raw = await response.json(); } catch { raw = undefined; }
    if (!response.ok) {
      const detail = raw ? flattenMessages(raw.messages) ?? JSON.stringify(raw) : undefined;
      return { ok: false, statusCode: response.status, raw, error: `SMS gateway responded with HTTP ${response.status}${detail ? ` — ${detail}` : ""}` };
    }
    if (raw?.status === "error") return { ok: false, statusCode: response.status, raw,
      error: flattenMessages(raw.messages) ?? "سرویس پیامک خطای نامشخصی برگرداند." };
    return { ok: true, statusCode: response.status, raw };
  } catch (err) {
    const error = err instanceof Error
      ? err.name === "TimeoutError" || err.name === "AbortError" ? "زمان اتصال به سرویس پیامک تمام شد (timeout)." : err.message
      : "خطای ناشناخته در ارسال پیامک";
    return { ok: false, error };
  }
}
export interface PortionCounts { full: number; half: number; }
function people(p: PortionCounts) { return p.full + p.half; }
function equivalent(p: PortionCounts) { return p.full + p.half / 2; }
function portionText(p: PortionCounts) { return `${p.full} پرس کامل + ${p.half} نصف‌پرس`; }
function fmt(n: number) { return Number.isInteger(n) ? String(n) : n.toLocaleString("fa-IR", { maximumFractionDigits: 1 }); }
function mealLine(mealName?: string) { return mealName ? [`🍲 غذای روز: ${mealName}`] : []; }

export function buildMealReportMessage(input: {
  galleryCount: PortionCounts; officeCount: PortionCounts; marketingCount: PortionCounts;
  timestampFa: string; mealName?: string;
}): string {
  const { galleryCount: g, officeCount: o, marketingCount: m, timestampFa, mealName } = input;
  return [
    "🍽️ گزارش برنامه غذایی بنیتاگلد", ...mealLine(mealName),
    `گالری بنیتا گلد: ${portionText(g)} | افراد: ${people(g)} | معادل: ${fmt(equivalent(g))}`,
    `دفتر حکیم بنیتا گلد: ${portionText(o)} | افراد: ${people(o)} | معادل: ${fmt(equivalent(o))}`,
    `دفتر دیجیتال مارکتینگ: ${portionText(m)} | افراد: ${people(m)} | معادل: ${fmt(equivalent(m))}`,
    `جمع افراد: ${people(g) + people(o) + people(m)}`,
    `مجموع معادل پرس: ${fmt(equivalent(g) + equivalent(o) + equivalent(m))}`,
    `تاریخ و ساعت ثبت: ${timestampFa}`,
  ].join("\n");
}
export function buildPartialMealReportMessage(input: {
  galleryCount: PortionCounts | null; officeCount: PortionCounts | null;
  marketingCount: PortionCounts | null; timestampFa: string; mealName?: string;
}): string {
  const { galleryCount: g, officeCount: o, marketingCount: m, timestampFa, mealName } = input;
  const entries = [{ label: "گالری بنیتا گلد", value: g }, { label: "دفتر حکیم بنیتا گلد", value: o },
    { label: "دفتر دیجیتال مارکتینگ", value: m }];
  const countPeople = entries.reduce((s, e) => s + (e.value ? people(e.value) : 0), 0);
  const countEquivalent = entries.reduce((s, e) => s + (e.value ? equivalent(e.value) : 0), 0);
  const lines = ["🍽️ گزارش برنامه غذایی بنیتاگلد", ...mealLine(mealName),
    "⚠️ گزارش پایان مهلت — بعضی محل‌ها ثبت نشده‌اند",
    ...entries.map(({ label, value }) => value
      ? `${label}: ${portionText(value)} | افراد: ${people(value)} | معادل: ${fmt(equivalent(value))}`
      : `${label}: ثبت نشده ✗`),
    `جمع افرادِ ثبت‌شده: ${countPeople}`, `مجموع معادل پرسِ ثبت‌شده: ${fmt(countEquivalent)}`,
    `تاریخ و ساعت ارسال: ${timestampFa}`];
  const missing = entries.filter((e) => e.value === null).map((e) => e.label);
  if (missing.length) lines.push(`بخش‌های ثبت‌نشده: ${missing.join("، ")}`);
  return lines.join("\n");
}
