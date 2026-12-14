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

echo "[4/5] Checking public application API..."
curl --fail --silent --show-error "${BASE_URL}/api/meal" >/dev/null
curl --fail --silent --show-error "${BASE_URL}/api/status" | node -e '
let input = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", chunk => input += chunk);
process.stdin.on("end", () => {
  try {
    const result = JSON.parse(input);
    if (result.ok !== true) process.exit(1);
    console.log("Application API: OK");
  } catch {
    process.exit(1);
  }
});
'

echo "[5/5] Checking scheduler container..."
docker compose ps cron

echo "Basic installation checks passed. This does NOT verify employee authentication, SMS delivery, backup restoration, or end-to-end ordering."
