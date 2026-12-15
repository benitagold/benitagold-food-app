import assert from "node:assert/strict";

process.env.VERCEL_ENV = "preview";
process.env.REDIS_KEY_PREFIX = "preview:";
process.env.REDIS_REST_URL = "https://redis.test.invalid";
process.env.REDIS_REST_TOKEN = "ci-only-token";

const store = new Map();
let evalCount = 0;
globalThis.fetch = async (_url, init) => {
  const parts = JSON.parse(String(init?.body));
  const command = String(parts[0]).toUpperCase();
  if (command === "EVAL") {
    evalCount += 1;
    const script = String(parts[1]);
    const keyCount = Number(parts[2]);
    const keys = parts.slice(3, 3 + keyCount);
    assert.equal(keyCount, 2);
    assert.match(keys[0], /^preview:benitagold:manager-meal-reminder:/);
    assert.match(keys[1], /^preview:benitagold:meal-plan:/);
    const [reminderKey, mealKey] = keys;
    if (store.has(mealKey) || store.has(reminderKey)) {
      return new Response(JSON.stringify({ result: 0 }), { status: 200 });
    }
    store.set(reminderKey, "sent-or-claimed");
    return new Response(JSON.stringify({ result: 1 }), { status: 200 });
  }
  throw new Error("Unexpected Redis command: " + command);
};

const { claimManagerMealReminder } = await import("../lib/day-record.ts");
const dateKey = "2026-12-17";
const mealKey = `preview:benitagold:meal-plan:${dateKey}`;

store.set(mealKey, JSON.stringify({ name: "زرشک‌پلو با مرغ", updatedAt: "2026-12-15T10:00:00.000Z" }));
assert.equal(await claimManagerMealReminder(dateKey, "already-has-meal"), false,
  "existing meal must suppress the reminder");

store.delete(mealKey);
assert.equal(await claimManagerMealReminder(dateKey, "slot-18-0"), true,
  "first schedule occurrence can be claimed");
assert.equal(await claimManagerMealReminder(dateKey, "slot-18-0"), false,
  "same schedule slot must not be claimed twice");

store.set(mealKey, JSON.stringify({ name: "قیمه", updatedAt: "2026-12-15T10:15:00.000Z" }));
assert.equal(await claimManagerMealReminder(dateKey, "slot-18-1"), false,
  "meal saved after an earlier reminder must suppress later reminders");

assert.equal(evalCount, 4);
console.log("Manager reminder guard: PASS (existing meal suppresses; same slot deduplicates; saved meal suppresses later slots; no SMS)");
