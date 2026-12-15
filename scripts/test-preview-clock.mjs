import assert from "node:assert/strict";
import {
  getManagerWindowStatus,
  getOrderWindowStatus,
  getOrderTargetDateKey,
} from "../lib/time-window.ts";

const now = new Date("2026-12-15T09:40:00.000Z"); // 13:10 Asia/Tehran

process.env.VERCEL_ENV = "preview";
process.env.PREVIEW_TEST_CLOCK = "19:00";
assert.equal(getManagerWindowStatus(now).isOpen, true);
assert.equal(getOrderTargetDateKey(now), "2026-12-16");
const order = getOrderWindowStatus(now);
assert.equal(order.isOpen, true);
assert.equal(order.isHoliday, false);
assert.equal(order.clock.hour, 19);

process.env.VERCEL_ENV = "production";
assert.equal(getManagerWindowStatus(now).isOpen, false);
assert.equal(getOrderTargetDateKey(now), "2026-12-15");
assert.equal(getOrderWindowStatus(now).clock.hour, 13);

console.log("Preview-only 19:00 clock opens both windows for 2026-12-16; Production remains on real time: PASS");
