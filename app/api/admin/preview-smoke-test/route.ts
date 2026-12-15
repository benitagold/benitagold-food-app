import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { Redis } from "@/lib/redis";
import { getMealPlan, saveMealPlan } from "@/lib/day-record";
import { getIndividualOrderRecord, saveIndividualOrder } from "@/lib/individual-orders";
import { sendSms } from "@/lib/sms";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TEST_DATE_KEY = "2099-12-15";
const CLAIM_KEY = "benitagold:preview-e2e-smoke:claimed";
const MEAL_KEY = `benitagold:meal-plan:${TEST_DATE_KEY}`;
const ORDERS_KEY = `benitagold:individual-orders:${TEST_DATE_KEY}`;

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

export async function GET(req: NextRequest) {
  if (
    process.env.VERCEL_ENV !== "preview" ||
    process.env.PREVIEW_SMOKE_TEST_ENABLED !== "true"
  ) {
    return NextResponse.json({ ok: false, error: "Preview smoke test is disabled." }, { status: 404 });
  }

  if (process.env.REDIS_KEY_PREFIX !== "preview:" || process.env.SMS_MODE !== "mock") {
    return NextResponse.json({ ok: false, error: "Preview isolation or SMS mock configuration is not valid." }, { status: 503 });
  }

  const expectedToken = process.env.PREVIEW_SMOKE_TEST_TOKEN ?? "";
  const suppliedToken = req.nextUrl.searchParams.get("token") ?? "";
  if (!expectedToken || !safeEqual(suppliedToken, expectedToken)) {
    return NextResponse.json({ ok: false, error: "Unauthorized." }, { status: 401 });
  }

  let redis: Redis;
  try {
    redis = new Redis({
      url: process.env.REDIS_REST_URL ?? process.env.KV_REST_API_URL ?? "",
      token: process.env.REDIS_REST_TOKEN ?? process.env.KV_REST_API_TOKEN ?? "",
    });
  } catch {
    return NextResponse.json({ ok: false, error: "Preview Redis is not configured." }, { status: 503 });
  }

  const claimed = await redis.set(CLAIM_KEY, "running", { ex: 600, nx: true });
  if (claimed !== "OK") {
    return NextResponse.json({ ok: false, error: "This one-time smoke test was already used." }, { status: 409 });
  }

  const steps: Record<string, boolean> = {};
  let status = 200;
  let errorMessage: string | null = null;

  try {
    // Use a completely synthetic identity so no real employee record is read
    // or modified by this infrastructure smoke test.
    const employee = {
      id: "preview-smoke-test-employee",
      name: "کارمند آزمایشی",
      phone: "09000000000",
    };
    steps.syntheticEmployeePrepared = true;

    const mealName = "غذای آزمایشی تست یکپارچه";
    const changed = await saveMealPlan(TEST_DATE_KEY, mealName);
    const storedMeal = await getMealPlan(TEST_DATE_KEY);
    steps.mealSavedAndReadBack = storedMeal?.name === mealName && (changed || storedMeal.name === mealName);
    if (!steps.mealSavedAndReadBack) throw new Error("Preview meal write/read-back check failed.");

    const orderResult = await saveIndividualOrder(TEST_DATE_KEY, {
      name: employee.name,
      phone: employee.phone,
      employeeId: employee.id,
      choice: "full",
    });
    const orderRecord = await getIndividualOrderRecord(TEST_DATE_KEY);
    const savedOrder = orderRecord.orders[employee.id];
    steps.employeeOrderSavedAndReadBack =
      (orderResult === "saved" || orderResult === "unchanged") &&
      savedOrder?.choice === "full" &&
      savedOrder?.phone === employee.phone;
    if (!steps.employeeOrderSavedAndReadBack) throw new Error("Preview employee order write/read-back check failed.");

    const managerPhone = process.env.MANAGER_SMS_PHONE?.replace(/\s+/g, "") ?? "";
    if (!/^09\d{9}$/.test(managerPhone)) throw new Error("Preview manager SMS destination is not configured.");
    const sms = await sendSms({
      to: managerPhone,
      message: [
        "🔔 شبیه‌سازی تغییر سفارش غذای کارکنان بنیتاگلد",
        `👤 کارمند: ${employee.name}`,
        `🍲 غذا: ${mealName}`,
        "🥘 انتخاب: یک پرس کامل",
      ].join("\n"),
    });
    steps.smsMockSucceeded = sms.ok && sms.simulated === true;
    const smsRaw = sms.raw && typeof sms.raw === "object"
      ? sms.raw as { providerContacted?: unknown }
      : {};
    steps.providerNotContacted = smsRaw.providerContacted === false;
    if (!steps.smsMockSucceeded || !steps.providerNotContacted) {
      throw new Error("SMS mock did not confirm a provider-free simulation.");
    }
  } catch (error) {
    status = 503;
    errorMessage = error instanceof Error ? error.message : "Preview smoke test failed.";
  } finally {
    try {
      await redis.del(MEAL_KEY, ORDERS_KEY, CLAIM_KEY);
      steps.syntheticDataCleaned = true;
    } catch (error) {
      status = 503;
      errorMessage = error instanceof Error ? "Smoke test completed but cleanup failed." : "Smoke test cleanup failed.";
      steps.syntheticDataCleaned = false;
    }
  }

  return NextResponse.json({
    ok: status === 200,
    testType: "Preview-only module integration smoke test; scheduled HTTP route guards were not invoked.",
    testDateKey: TEST_DATE_KEY,
    steps,
    realSmsSent: false,
    providerContacted: false,
    error: errorMessage,
  }, { status });
}
