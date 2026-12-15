import { handleSchedule } from "@vercel/schedules";
import { claimManagerMealReminder, getMealPlan } from "@/lib/day-record";
import {
  getManagerWindowStatus,
  getNextTehranDateKey,
  getTehranClock,
} from "@/lib/time-window";
import { sendSms } from "@/lib/sms";

export const runtime = "nodejs";

/**
 * Vercel Schedules entry point.
 *
 * Production sends through the configured provider. Preview is permitted only
 * when SMS_MODE=mock; lib/sms.ts then returns a simulated result without
 * contacting the provider. The Docker scheduler keeps using the separate
 * GET /api/cron/manager-meal-reminder endpoint.
 */
export const POST = handleSchedule(async (metadata) => {
  const environment = process.env.VERCEL_ENV;
  const previewMockEnabled =
    environment === "preview" && process.env.SMS_MODE === "mock";

  if (environment !== "production" && !previewMockEnabled) {
    console.info("Manager meal reminder skipped: environment is not enabled.");
    return;
  }

  const scheduledAt =
    metadata.scheduledAt instanceof Date
      ? metadata.scheduledAt
      : new Date(String(metadata.scheduledAt));

  if (!Number.isFinite(scheduledAt.getTime())) {
    throw new Error("Schedule metadata did not include a valid scheduledAt value.");
  }

  const actualNow = new Date();
  const scheduledClock = getTehranClock(scheduledAt);
  const actualClock = getTehranClock(actualNow);
  const scheduledWindow = getManagerWindowStatus(scheduledAt);
  const actualWindow = getManagerWindowStatus(actualNow);

  // Vercel may deliver a scheduled run after its nominal time (jitter).
  // Check both clocks to prevent a delayed late-night reminder after midnight.
  if (
    !scheduledWindow.isOpen ||
    scheduledClock.hour < 18 ||
    scheduledClock.hour > 23 ||
    !actualWindow.isOpen ||
    actualClock.hour < 18 ||
    actualClock.hour > 23
  ) {
    console.info("Manager meal reminder skipped: outside the Tehran planning window.", {
      scheduledAt: scheduledAt.toISOString(),
      actualAt: actualNow.toISOString(),
      scheduledTehranHour: scheduledClock.hour,
      actualTehranHour: actualClock.hour,
    });
    return;
  }

  const targetDate = getNextTehranDateKey(actualNow);
  const existingMeal = await getMealPlan(targetDate);

  // The saved meal is the source of truth: once it exists, reminders stop.
  if (existingMeal?.name?.trim()) {
    console.info("Manager meal reminder skipped: tomorrow's meal is already registered.", {
      targetDate,
      updatedAt: existingMeal.updatedAt,
    });
    return;
  }

  const claimed = await claimManagerMealReminder(targetDate, metadata.executionId);
  if (!claimed) {
    console.info("Manager meal reminder skipped: this schedule occurrence was already processed.", {
      targetDate,
      executionId: metadata.executionId,
    });
    return;
  }

  // Recheck after the atomic claim to avoid racing with the manager's save.
  const mealAfterClaim = await getMealPlan(targetDate);
  if (mealAfterClaim?.name?.trim()) {
    console.info("Manager meal reminder skipped: meal was saved during the check.", {
      targetDate,
    });
    return;
  }

  const phone = process.env.MANAGER_SMS_PHONE?.replace(/\s+/g, "") ?? "";
  if (!/^09\d{9}$/.test(phone)) {
    throw new Error("MANAGER_SMS_PHONE is missing or invalid.");
  }

  const message = [
    "⏰ یادآوری ثبت غذای فردا — بنیتاگلد",
    "هنوز غذای فردا در سامانه ثبت نشده است.",
    "لطفاً تا پایان امشب (ساعت ۲۴ به وقت تهران) نام غذا را ثبت کنید.",
    "پنل مدیر:",
    `${process.env.APP_BASE_URL?.replace(/\/$/, "") ?? "https://benitagold-food-app.vercel.app"}/admin`,
  ].join("\n");

  const result = await sendSms({ to: phone, message });
  if (!result.ok) {
    console.error("Manager meal reminder SMS failed:", {
      targetDate,
      executionId: metadata.executionId,
      error: result.error,
    });
    throw new Error(`Manager meal reminder SMS failed: ${result.error ?? "unknown error"}`);
  }

  console.info("Manager meal reminder completed.", {
    targetDate,
    executionId: metadata.executionId,
    scheduledAt: scheduledAt.toISOString(),
    simulated: result.simulated === true,
  });
});
