import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

function createMockServer(store) {
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const parts = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    const command = String(parts[0]).toUpperCase();
    let result = null;
    if (command === "SCAN") {
      const keys = [...store.keys()].filter((key) => key.startsWith("benitagold:"));
      result = ["0", keys];
    } else if (command === "GET") {
      result = store.get(String(parts[1]))?.value ?? null;
    } else if (command === "PTTL") {
      result = store.get(String(parts[1]))?.ttl ?? -2;
    } else if (command === "SET") {
      const key = String(parts[1]);
      if (parts.includes("NX") && store.has(key)) result = null;
      else {
        const px = parts.indexOf("PX");
        store.set(key, { value: String(parts[2]), ttl: px >= 0 ? Number(parts[px + 1]) : -1 });
        result = "OK";
      }
    } else {
      res.writeHead(400, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "Unsupported mock command" }));
      return;
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ result }));
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      resolve({ server, url: "http://127.0.0.1:" + address.port });
    });
  });
}

const upstream = new Map([
  ["benitagold:meal-plan:2030-01-01", { value: '{"name":"آزمایشی"}', ttl: -1 }],
  ["benitagold:employees", { value: "[]", ttl: 30_000 }],
  ["benitagold:archive:2030-01-01", { value: '{"archived":true}', ttl: 120_000 }],
  ["unrelated:key", { value: "leave-me", ttl: -1 }],
]);
const local = new Map([["benitagold:employees", { value: "local-employees", ttl: -1 }]]);
const source = await createMockServer(upstream);
const destination = await createMockServer(local);
let stdout = "";
let stderr = "";
try {
  const scriptPath = fileURLToPath(new URL("./migrate-upstash-to-local.mjs", import.meta.url));
  const child = spawn(process.execPath, [scriptPath], {
    env: { ...process.env, KV_REST_API_URL: source.url, KV_REST_API_TOKEN: "mock-source-token", REDIS_REST_URL: destination.url, REDIS_REST_TOKEN: "mock-destination-token", MIGRATION_CONFIRM: "YES", MIGRATION_KEY_PATTERN: "benitagold:*" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stdout.on("data", (chunk) => { stdout += chunk; });
  child.stderr.on("data", (chunk) => { stderr += chunk; });
  const exitCode = await new Promise((resolve, reject) => { child.once("error", reject); child.once("close", resolve); });
  if (exitCode !== 0) throw new Error("Migration process failed: " + stderr + stdout);
  if (!stdout.includes('"copied": 2') || !stdout.includes('"skipped": 1')) throw new Error("Unexpected migration totals: " + stdout);
  if (local.get("benitagold:employees")?.value !== "local-employees") throw new Error("Migration overwrote an existing destination key.");
  if (local.get("benitagold:meal-plan:2030-01-01")?.value !== '{"name":"آزمایشی"}') throw new Error("Migration did not copy a source value.");
  if (local.get("benitagold:archive:2030-01-01")?.ttl !== 120_000) throw new Error("Migration did not preserve the source TTL.");
  if (!upstream.has("benitagold:meal-plan:2030-01-01") || !upstream.has("benitagold:employees")) throw new Error("Migration modified the Upstash source.");
  console.log("Upstash migration mock test: PASS");
} finally {
  source.server.close();
  destination.server.close();
}
