import { handleSchedule } from "@vercel/schedules";
import {
  claimManagerMealReminder,
  getMealPlan,
} from "@/lib/day-record";
import {
  getManagerWindowStatus,
  getNextTehranDateKey,
  getTehranClock,
} from "@/lib/time-window";
import { sendSms } from "@/lib/sms";

export const runtime = "nodejs";

function getManagerPhone(): string {
  const phone = process.env.MANAGER_SMS_PHONE?.replace(/\s+/g, "");
  if (!phone || !/^09\d{9}$/.test(phone)) {
    throw new Error("MANAGER_SMS_PHONE is missing or invalid.");
  }
  return phone;
}

export const POST = handleSchedule(async (metadata) => {
  if (process.env.VERCEL_ENV !== "production") {
    console.info("Manager meal reminder skipped outside Production.");
    return;
  }

  const scheduledAt =
    metadata.scheduledAt instanceof Date
      ? metadata.scheduledAt
      : new Date(String(metadata.scheduledAt));

  if (!Number.isFinite(scheduledAt.getTime())) {
    throw new Error("Schedule metadata did not include a valid scheduledAt value.");
  }

  // Vercel may deliver a scheduled run after its nominal time (jitter).
  // Check the actual Tehran time too, so a delayed 23:45 run cannot send
  // an unwanted reminder after midnight.
  const actualNow = new Date();
  const scheduledClock = getTehranClock(scheduledAt);
  const actualClock = getTehranClock(actualNow);
  const scheduledWindow = getManagerWindowStatus(scheduledAt);
  const actualWindow = getManagerWindowStatus(actualNow);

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

  // The existence of tomorrow's meal plan is the source of truth. Once saved,
  // all later 15-minute reminders for this date stop automatically.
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

  // Recheck after the atomic occurrence claim to narrow the race with a
  // simultaneous manager save.
  const mealAfterClaim = await getMealPlan(targetDate);
  if (mealAfterClaim?.name?.trim()) {
    console.info("Manager meal reminder skipped: meal was saved during the check.", {
      targetDate,
    });
    return;
  }

  const message = [
    "⏰ یادآوری ثبت غذای فردا — بنیتاگلد",
    "هنوز غذای فردا در سامانه ثبت نشده است.",
    "لطفاً تا پایان امشب (ساعت ۲۴ به وقت تهران) نام غذا را ثبت کنید.",
    "پنل مدیر:",
    "https://benitagold-food-app.vercel.app/admin",
  ].join("\n");

  const result = await sendSms({ to: getManagerPhone(), message });

  if (!result.ok) {
    console.error("Manager meal reminder SMS failed:", {
      targetDate,
      executionId: metadata.executionId,
      error: result.error,
    });
    // Throw so the failed schedule is visible in Vercel's Schedules history.
    // The next 15-minute occurrence has its own executionId and can try again.
    throw new Error(`Manager meal reminder SMS failed: ${result.error ?? "unknown error"}`);
  }

  console.info("Manager meal reminder sent.", {
    targetDate,
    executionId: metadata.executionId,
    scheduledAt: scheduledAt.toISOString(),
  });
});
