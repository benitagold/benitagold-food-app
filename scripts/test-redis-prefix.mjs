import assert from "node:assert/strict";
import { Redis } from "../lib/redis.ts";

const commands = [];
globalThis.fetch = async (_url, init) => {
  const parts = JSON.parse(String(init?.body));
  commands.push(parts);
  const command = String(parts[0]).toUpperCase();
  let result = null;
  if (command === "SET") result = "OK";
  if (command === "EVAL") result = 1;
  if (command === "DEL") result = 1;
  if (command === "SCAN") {
    result = ["0", ["preview:benitagold:individual-orders:2026-12-15"]];
  }
  return new Response(JSON.stringify({ result }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
};

const options = { url: "https://redis.example.invalid", token: "test-token" };

process.env.VERCEL_ENV = "preview";
process.env.REDIS_KEY_PREFIX = "preview:";
const preview = new Redis(options);

await preview.get("benitagold:employees");
assert.deepEqual(commands.pop(), ["GET", "preview:benitagold:employees"]);

await preview.set("benitagold:meal-plan:2026-12-15", "test meal");
assert.deepEqual(commands.pop(), ["SET", "preview:benitagold:meal-plan:2026-12-15", "test meal"]);

await preview.eval("return 1", ["benitagold:record:2026-12-15"], []);
assert.deepEqual(commands.pop(), ["EVAL", "return 1", 1, "preview:benitagold:record:2026-12-15"]);

const [cursor, keys] = await preview.scan("0", "benitagold:individual-orders:*", 200);
assert.equal(cursor, "0");
assert.deepEqual(keys, ["benitagold:individual-orders:2026-12-15"]);
assert.deepEqual(commands.pop(), [
  "SCAN", "0", "MATCH", "preview:benitagold:individual-orders:*", "COUNT", 200,
]);

await preview.del("benitagold:employees");
assert.deepEqual(commands.pop(), ["DEL", "preview:benitagold:employees"]);

process.env.VERCEL_ENV = "production";
process.env.REDIS_KEY_PREFIX = "preview:";
const production = new Redis(options);
await production.get("benitagold:employees");
assert.deepEqual(commands.pop(), ["GET", "benitagold:employees"]);

process.env.VERCEL_ENV = "preview";
delete process.env.REDIS_KEY_PREFIX;
assert.throws(() => new Redis(options), /REDIS_KEY_PREFIX/);

console.log("Preview Redis prefix isolation and Production key compatibility: PASS");
