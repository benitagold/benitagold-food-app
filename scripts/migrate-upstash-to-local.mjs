const upstreamUrl = process.env.KV_REST_API_URL;
const upstreamToken = process.env.KV_REST_API_TOKEN;
const localUrl = process.env.REDIS_REST_URL;
const localToken = process.env.REDIS_REST_TOKEN;
const pattern = process.env.MIGRATION_KEY_PATTERN || "benitagold:*";

if (process.env.MIGRATION_CONFIRM !== "YES") {
  throw new Error("Set MIGRATION_CONFIRM=YES after backing up both databases.");
}
if (!upstreamUrl || !upstreamToken || !localUrl || !localToken) {
  throw new Error("Set KV_REST_API_URL, KV_REST_API_TOKEN, REDIS_REST_URL, and REDIS_REST_TOKEN.");
}

async function command(url, token, parts) {
  const response = await fetch(url.replace(/\/$/, ""), {
    method: "POST",
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(parts),
    signal: AbortSignal.timeout(20_000),
    cache: "no-store",
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload || payload.error) {
    throw new Error(payload?.error || "Redis command failed with HTTP " + response.status + ".");
  }
  return payload.result;
}

let cursor = "0";
let scanned = 0;
let copied = 0;
let skipped = 0;
console.log("Starting non-destructive migration for key pattern: " + pattern);
console.log("The Upstash source will not be modified.");

do {
  const page = await command(upstreamUrl, upstreamToken, ["SCAN", cursor, "MATCH", pattern, "COUNT", "250"]);
  if (!Array.isArray(page) || page.length < 2 || !Array.isArray(page[1])) {
    throw new Error("Upstash SCAN returned an unexpected response.");
  }
  cursor = String(page[0]);
  for (const key of page[1]) {
    scanned += 1;
    const value = await command(upstreamUrl, upstreamToken, ["GET", String(key)]);
    if (value === null || value === undefined) { skipped += 1; continue; }
    const ttl = Number(await command(upstreamUrl, upstreamToken, ["PTTL", String(key)]));
    if (ttl === -2 || ttl === 0) { skipped += 1; continue; }
    const storedValue = typeof value === "string" ? value : JSON.stringify(value);
    if (storedValue === undefined) { skipped += 1; continue; }
    const setArgs = ["SET", String(key), storedValue];
    if (ttl > 0) setArgs.push("PX", String(ttl));
    setArgs.push("NX");
    const result = await command(localUrl, localToken, setArgs);
    if (result === "OK") copied += 1;
    else skipped += 1;
    if (copied > 0 && copied % 100 === 0) console.log("Copied " + copied + " keys...");
  }
} while (cursor !== "0");

console.log(JSON.stringify({ pattern, scanned, copied, skipped, sourcePreserved: true, localKeysNeverOverwritten: true }, null, 2));
