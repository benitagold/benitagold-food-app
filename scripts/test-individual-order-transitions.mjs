import assert from "node:assert/strict";
import { createHash } from "node:crypto";

// Configure the module-level Redis client before importing the order service.
process.env.VERCEL_ENV = "preview";
process.env.REDIS_KEY_PREFIX = "preview:";
process.env.REDIS_REST_URL = "https://redis.test.invalid";
process.env.REDIS_REST_TOKEN = "ci-only-token";

const records = new Map();
let evalCalls = 0;
globalThis.fetch = async (_url, init) => {
  const parts = JSON.parse(String(init?.body));
  assert.equal(parts[0], "EVAL", "order persistence must use the atomic Redis Lua script");
  evalCalls += 1;

  const key = parts[3];
  const archiveKey = parts[4];
  const employeeKey = parts[5];
  const dateKey = parts[6];
  const incoming = JSON.parse(parts[7]);
  assert.match(key, /^preview:benitagold:individual-orders:/);
  assert.match(archiveKey, /^preview:benitagold:individual-orders-archive:/);

  if (records.has(archiveKey)) {
    return new Response(JSON.stringify({ result: "locked" }), { status: 200 });
  }

  const record = records.get(key) ?? {
    dateKey,
    orders: {},
    smsSent: false,
    smsClaimed: false,
    archived: false,
  };
  if (record.archived || record.smsSent || record.smsClaimed) {
    return new Response(JSON.stringify({ result: "locked" }), { status: 200 });
  }

  const previous = record.orders[employeeKey];
  if (previous?.choice === incoming.choice) {
    return new Response(JSON.stringify({ result: "unchanged" }), { status: 200 });
  }

  record.orders[employeeKey] = incoming;
  records.set(key, record);
  return new Response(JSON.stringify({ result: "saved" }), { status: 200 });
};

const { saveIndividualOrder, getIndividualOrderRecord } = await import("../lib/individual-orders.ts");
const dateKey = "2026-12-16";
const employee = {
  name: "CI Test Employee",
  phone: "09000000000",
  employeeId: "ci-employee-1",
};
const employeeKey = employee.employeeId || createHash("sha256").update(employee.phone).digest("hex");

// The route sends a manager notification only when saveIndividualOrder returns
// "saved". Count that contract here without invoking any SMS provider.
const notifications = [];
async function submit(choice) {
  const result = await saveIndividualOrder(dateKey, { ...employee, choice });
  if (result === "saved") notifications.push(choice);
  return result;
}

assert.equal(await submit("full"), "saved", "initial order should be created");
assert.equal(await submit("half"), "saved", "full -> half should update the existing order");
assert.equal(await submit("none"), "saved", "half -> none should update the existing order");
assert.equal(await submit("none"), "unchanged", "reselecting the same choice must be a no-op");

const record = await getIndividualOrderRecord(dateKey);
assert.equal(Object.keys(record.orders).length, 1, "updates must not create duplicate employee records");
assert.equal(record.orders[employeeKey].choice, "none", "latest choice must be retained");
assert.deepEqual(notifications, ["full", "half", "none"], "same-choice submission must not trigger another notification");
assert.equal(evalCalls, 4, "all four submissions should be checked atomically by Redis");

console.log("Individual order transitions: PASS (create, update full->half, update half->none, same-choice no-op; no SMS/network calls)");
