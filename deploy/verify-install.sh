#!/bin/sh
set -eu

BASE_URL="${1:-http://127.0.0.1:3000}"

echo "[1/5] Checking Docker services..."
docker compose ps

echo "[2/5] Checking Redis persistence service..."
redis_ping="$(docker compose exec -T redis sh -lc 'REDISCLI_AUTH="$REDIS_PASSWORD" redis-cli --no-auth-warning ping')"
[ "$redis_ping" = "PONG" ] || { echo "Redis did not return PONG." >&2; exit 1; }
echo "Redis: OK"

echo "[3/5] Checking private Redis REST bridge..."
docker compose exec -T redis-api node -e "fetch('http://127.0.0.1:8080/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
echo "Redis bridge: OK"
docker compose exec -T app node --input-type=module -e '
const endpoint = process.env.REDIS_REST_URL;
const token = process.env.REDIS_REST_TOKEN;
async function command(parts) {
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    body: JSON.stringify(parts),
  });
  const payload = await response.json();
  if (!response.ok || payload.error) throw new Error(payload.error || "Redis command failed");
  return payload.result;
}
const key = "benitagold:install-smoke";
try {
  await command(["SET", key, "ok", "EX", 30]);
  const value = await command(["GET", key]);
  const evaluated = await command(["EVAL", "return redis.call(string.char(71,69,84), KEYS[1])", 1, key]);
  if (value !== "ok" || evaluated !== "ok") throw new Error("Redis command result mismatch");
  console.log("Redis GET/SET/EVAL: OK");
} finally {
  await command(["DEL", key]);
}
'

echo "[4/5] Checking public application API..."
curl --fail --silent --show-error "${BASE_URL}/api/meal" >/dev/null
curl --fail --silent --show-error "${BASE_URL}/api/status" >/dev/null
curl --fail --silent --show-error "${BASE_URL}/api/auth/config" >/dev/null
docker compose exec -T app node --input-type=module -e '
const response = await fetch("http://127.0.0.1:3000/api/admin/orders", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ password: process.env.MANAGER_PASSWORD }),
});
const payload = await response.json();
if (!response.ok || payload.ok !== true || !Array.isArray(payload.history)) {
  throw new Error(payload.error || "Manager order-history API check failed");
}
console.log("Manager order-history API and Redis SCAN: OK");
'
echo "Application API and employee login mode: OK"

echo "[5/5] Checking scheduler container..."
if ! docker compose ps --status running --services | grep -qx cron; then
  echo "Scheduler container is not running." >&2
  exit 1
fi
echo "Scheduler: OK"

echo "Basic installation checks passed. This does NOT verify employee authentication, SMS delivery, backup restoration, or end-to-end ordering."
