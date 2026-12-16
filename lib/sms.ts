const IRANPAYAMAK_ENDPOINT = "https://api.iranpayamak.com/ws/v1/sms/simple";
const SMSIR_BASE_URL = "https://api.sms.ir";
export interface SmsPayload { to: string; message: string; }
export interface SmsResult { ok: boolean; statusCode?: number; raw?: unknown; error?: string; simulated?: boolean; }
interface IranPayamakResponse { status?: "success" | "error"; data?: number; messages?: string | string[] | Record<string, string | string[]> | null; }
interface SmsIrResponse { status?: number; message?: string; data?: unknown; }

function readEnvOrThrow(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable "${name}".`);
  return value;
}
function provider(): "iranpayamak" | "smsir" {
  const value = (process.env.SMS_PROVIDER || "iranpayamak").toLowerCase();
  if (value !== "iranpayamak" && value !== "smsir") {
    throw new Error("SMS_PROVIDER must be iranpayamak or smsir.");
  }
  return value;
}
function productionAllowed(): boolean {
  return process.env.VERCEL_ENV === "production";
}
function previewMockAllowed(): boolean {
  // Mocking is deliberately limited to Vercel Preview. Production ignores
  // SMS_MODE and always follows the real provider path.
  return process.env.VERCEL_ENV === "preview" && process.env.SMS_MODE === "mock";
}
function flattenMessages(messages: IranPayamakResponse["messages"]): string | undefined {
  if (!messages) return undefined;
  if (typeof messages === "string") return messages;
  if (Array.isArray(messages)) return messages.join(" — ");
  return Object.entries(messages).map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(", ") : v}`).join(" | ");
}
async function parseJson(response: Response): Promise<unknown> {
  try { return await response.json(); } catch { return undefined; }
}
function smsIrError(raw: SmsIrResponse | undefined): string {
  return raw?.message || "سرویس SMS.ir ارسال را تأیید نکرد.";
}

/** Send a free-form text message through the provider selected at installation. */
async function sendViaConfiguredProvider(payload: SmsPayload): Promise<SmsResult> {
  try {
    if (provider() === "smsir") {
      const apiKey = readEnvOrThrow("SMSIR_API_KEY");
      const lineNumber = Number(readEnvOrThrow("SMSIR_LINE_NUMBER"));
      if (!Number.isSafeInteger(lineNumber) || lineNumber <= 0) {
        return { ok: false, error: "شماره خط SMS.ir نامعتبر است." };
      }
      const response = await fetch(`${SMSIR_BASE_URL}/v1/send/bulk`, {
        method: "POST",
        headers: { "X-API-KEY": apiKey, Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify({ lineNumber, messageText: payload.message, mobiles: [payload.to] }),
        signal: AbortSignal.timeout(10_000),
      });
      const raw = await parseJson(response) as SmsIrResponse | undefined;
      if (!response.ok || (raw?.status !== 1 && raw?.status !== 200)) {
        return { ok: false, statusCode: response.status, raw, error: smsIrError(raw) };
      }
      return { ok: true, statusCode: response.status, raw };
    }

    const body = {
      text: payload.message,
      line_number: readEnvOrThrow("IRANPAYAMAK_LINE_NUMBER"),
      recipients: [payload.to],
      number_format: "english",
      schedule: null,
    };
    const response = await fetch(IRANPAYAMAK_ENDPOINT, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        "Api-Key": readEnvOrThrow("IRANPAYAMAK_API_KEY"),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
    const raw = await parseJson(response) as IranPayamakResponse | undefined;
    if (!response.ok) {
      const detail = raw ? flattenMessages(raw.messages) ?? JSON.stringify(raw) : undefined;
      return { ok: false, statusCode: response.status, raw, error: `درگاه پیامک پاسخ HTTP ${response.status} برگرداند${detail ? ` — ${detail}` : ""}` };
    }
    if (raw?.status === "error") {
      return { ok: false, statusCode: response.status, raw, error: flattenMessages(raw.messages) ?? "سرویس پیامک خطای نامشخصی برگرداند." };
    }
    return { ok: true, statusCode: response.status, raw };
  } catch (err) {
    const error = err instanceof Error
      ? err.name === "TimeoutError" || err.name === "AbortError" ? "زمان اتصال به سرویس پیامک تمام شد (timeout)." : err.message
      : "خطای ناشناخته در ارسال پیامک";
    return { ok: false, error };
  }
}

/** Normal application SMS path: real delivery is Production-only; Preview may mock. */
export async function sendSms(payload: SmsPayload): Promise<SmsResult> {
  if (!productionAllowed()) {
    if (previewMockAllowed()) {
      return {
        ok: true,
        simulated: true,
        statusCode: 200,
        raw: { mode: "mock", providerContacted: false },
      };
    }
    return { ok: false, error: "ارسال پیامک فقط در محیط عملیاتی فعال است." };
  }
  return sendViaConfiguredProvider(payload);
}

/**
 * Explicit, narrowly-scoped one-off test path. This is not used by normal
 * application flows and is unavailable outside Preview. The only permitted
 * destination is the manager phone stored in server-side environment config.
 */
export async function sendPreviewTestSms(payload: SmsPayload): Promise<SmsResult> {
  if (process.env.VERCEL_ENV !== "preview" || process.env.SMS_LIVE_TEST_ENABLED !== "true") {
    return { ok: false, error: "ارسال آزمایشی واقعی فقط با مجوز فعال در Preview امکان‌پذیر است." };
  }
  const managerPhone = process.env.MANAGER_SMS_PHONE?.trim() ?? "";
  if (!/^09\d{9}$/.test(managerPhone) || payload.to !== managerPhone) {
    return { ok: false, error: "شماره مقصد فقط باید شماره مدیرِ پیکربندی‌شده در سرور باشد." };
  }
  return sendViaConfiguredProvider(payload);
}

/**
 * Send an OTP using the selected provider. SMS.ir requires a pre-approved
 * verification template in the SMS.ir panel; its numeric template ID and
 * named placeholder are supplied through environment variables.
 */
export async function sendVerificationCode(to: string, code: string): Promise<SmsResult> {
  if (!productionAllowed()) {
    return { ok: false, error: "ارسال کد تأیید فقط در محیط عملیاتی فعال است." };
  }
  if (provider() === "iranpayamak") {
    return sendSms({ to, message: `کد ورود شما به سامانه سفارش غذای بنیتاگلد: ${code}\nاعتبار کد: ۵ دقیقه` });
  }
  try {
    const apiKey = readEnvOrThrow("SMSIR_API_KEY");
    const templateId = Number(readEnvOrThrow("SMSIR_OTP_TEMPLATE_ID"));
    if (!Number.isSafeInteger(templateId) || templateId <= 0) {
      return { ok: false, error: "شناسه قالب تأیید SMS.ir نامعتبر است." };
    }
    const parameterName = process.env.SMSIR_OTP_PARAMETER_NAME?.trim() || "Code";
    const response = await fetch(`${SMSIR_BASE_URL}/v1/send/verify/`, {
      method: "POST",
      headers: { "X-API-KEY": apiKey, Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify({
        mobile: to,
        templateId,
        parameters: [{ name: parameterName, value: code }],
      }),
      signal: AbortSignal.timeout(10_000),
    });
    const raw = await parseJson(response) as SmsIrResponse | undefined;
    if (!response.ok || (raw?.status !== 1 && raw?.status !== 200)) {
      return { ok: false, statusCode: response.status, raw, error: smsIrError(raw) };
    }
    return { ok: true, statusCode: response.status, raw };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "خطای ناشناخته در ارسال کد تأیید SMS.ir" };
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
