/** All scheduling decisions use Asia/Tehran, regardless of the Vercel region. */
const ALLOWED_WEEKDAYS = new Set([6, 0, 1, 2, 3]);
const OPEN_HOUR = 9;
const MANAGER_OPEN_HOUR = 18;
const TIMEZONE = "Asia/Tehran";
const WEEKDAY_LABELS_FA: Record<number, string> = {
  0: "یکشنبه", 1: "دوشنبه", 2: "سه‌شنبه", 3: "چهارشنبه",
  4: "پنجشنبه", 5: "جمعه", 6: "شنبه",
};

export interface TehranClock {
  weekday: number; hour: number; minute: number; weekdayLabel: string; isoLikeString: string;
}
export function getTehranClock(date: Date = new Date()): TehranClock {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: TIMEZONE, weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false,
  }).formatToParts(date);
  const weekdayShort = parts.find((p) => p.type === "weekday")?.value ?? "Sun";
  let hour = Number(parts.find((p) => p.type === "hour")?.value ?? "0");
  const minute = Number(parts.find((p) => p.type === "minute")?.value ?? "0");
  if (hour === 24) hour = 0;

  // Temporary test clock is intentionally available only on Vercel Preview.
  // The exact fixed value opens the manager and order windows for a controlled
  // end-to-end UI test; Production always uses the real Tehran clock.
  if (process.env.VERCEL_ENV === "preview" && process.env.PREVIEW_TEST_CLOCK === "19:00") {
    hour = 19;
    minute = 0;
  }

  const weekdayMap: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  const weekday = weekdayMap[weekdayShort] ?? 0;
  return { weekday, hour, minute, weekdayLabel: WEEKDAY_LABELS_FA[weekday], isoLikeString: date.toISOString() };
}
export interface WindowStatus {
  isOpen: boolean; isHoliday: boolean; holidayName: string | null; clock: TehranClock; message: string;
}
export function getOrderWindowStatus(date: Date = new Date()): WindowStatus {
  const clock = getTehranClock(date);
  const inWindow = clock.hour >= MANAGER_OPEN_HOUR || clock.hour < OPEN_HOUR;
  const targetDateKey = clock.hour >= MANAGER_OPEN_HOUR ? getNextTehranDateKey(date) : getTehranDateKey(date);
  const targetDate = new Date(`${targetDateKey}T12:00:00.000Z`);
  const targetClock = getTehranClock(targetDate);
  const holidayName = getHolidayName(targetDate);
  const isHoliday = holidayName !== null;
  const isOpen = inWindow && ALLOWED_WEEKDAYS.has(targetClock.weekday) && !isHoliday;
  const message = isHoliday
    ? `روز سفارش تعطیل رسمی (${holidayName}) است؛ ثبت سفارش غیرفعال است.`
    : isOpen
      ? "ثبت سفارش غذای روز فعال است. هر شخص فقط سفارش خودش را ثبت کند."
      : "ثبت سفارش از زمان ثبت غذای فردا تا ساعت ۹ صبح روز سفارش فعال است.";
  return { isOpen, isHoliday, holidayName, clock, message };
}
export function getManagerWindowStatus(date: Date = new Date()) {
  const clock = getTehranClock(date);
  const isOpen = clock.hour >= MANAGER_OPEN_HOUR;
  return {
    isOpen, clock,
    message: isOpen
      ? "زمان ثبت غذای فردا فعال است."
      : "ثبت غذای فردا هر روز از ساعت ۱۸ تا ۲۴ به وقت تهران فعال می‌شود.",
  };
}
export function formatTehranTimestamp(date: Date = new Date()): string {
  return new Intl.DateTimeFormat("fa-IR", { timeZone: TIMEZONE, dateStyle: "full", timeStyle: "short" }).format(date);
}
function tehranDateParts(date: Date) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: TIMEZONE, year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(date);
}
export function getTehranDateKey(date: Date = new Date()): string {
  const p = tehranDateParts(date);
  const y = p.find((x) => x.type === "year")?.value ?? "0000";
  const m = p.find((x) => x.type === "month")?.value ?? "01";
  const d = p.find((x) => x.type === "day")?.value ?? "01";
  return `${y}-${m}-${d}`;
}
export function getNextTehranDateKey(date: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: TIMEZONE, year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(date);
  const y = Number(parts.find((x) => x.type === "year")?.value);
  const m = Number(parts.find((x) => x.type === "month")?.value);
  const d = Number(parts.find((x) => x.type === "day")?.value);
  return getTehranDateKey(new Date(Date.UTC(y, m - 1, d + 1, 12)));
}
export function getOrderTargetDateKey(date: Date = new Date()): string {
  return getTehranClock(date).hour >= MANAGER_OPEN_HOUR ? getNextTehranDateKey(date) : getTehranDateKey(date);
}
export function isOrderDayToday(date: Date = new Date()): boolean {
  const clock = getTehranClock(date);
  return ALLOWED_WEEKDAYS.has(clock.weekday) && !isHolidayToday(date);
}
const HOLIDAY_DATES: Record<string, string> = {
  "2026-08-04": "اربعین حسینی",
  "2026-08-12": "رحلت حضرت رسول اکرم (ص) و شهادت امام حسن مجتبی (ع)",
  "2026-08-30": "میلاد حضرت رسول اکرم (ص) و امام جعفر صادق (ع)",
  "2026-12-23": "ولادت امام علی (ع) و روز پدر",
  "2027-01-06": "مبعث حضرت رسول اکرم (ص)",
  "2027-02-28": "شهادت حضرت علی (ع)",
  "2027-03-10": "عید سعید فطر",
  "2027-03-20": "روز ملی شدن صنعت نفت ایران",
};
export function getHolidayName(date: Date = new Date()): string | null {
  return HOLIDAY_DATES[getTehranDateKey(date)] ?? null;
}
export function isHolidayToday(date: Date = new Date()): boolean {
  return getHolidayName(date) !== null;
}
