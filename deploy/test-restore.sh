#!/bin/sh
# Exercise the documented RDB snapshot + restore path against a disposable Redis.
set -eu

SOURCE_KEY="benitagold:restore-smoke:$(date +%s)-$$"
SOURCE_VALUE="restore-ok"
BACKUP_IN_CONTAINER="/data/restore-smoke.rdb"
TMP_DIR="$(mktemp -d)"
RESTORE_CONTAINER="benitagold-restore-smoke-$$"
cleanup() {
  docker rm -f "$RESTORE_CONTAINER" >/dev/null 2>&1 || true
  docker compose exec -T redis sh -lc "REDISCLI_AUTH=\"\$REDIS_PASSWORD\" redis-cli --no-auth-warning DEL '$SOURCE_KEY' >/dev/null 2>&1 || true; rm -f '$BACKUP_IN_CONTAINER'" >/dev/null 2>&1 || true
  rm -rf "$TMP_DIR"
}
trap cleanup EXIT INT TERM

echo "[1/4] Writing a disposable source record..."
docker compose exec -T redis sh -lc "REDISCLI_AUTH=\"\$REDIS_PASSWORD\" redis-cli --no-auth-warning SET '$SOURCE_KEY' '$SOURCE_VALUE'"

echo "[2/4] Creating an RDB snapshot using the documented Redis command..."
docker compose exec -T redis sh -lc "REDISCLI_AUTH=\"\$REDIS_PASSWORD\" redis-cli --no-auth-warning --rdb '$BACKUP_IN_CONTAINER' >/dev/null"
docker compose cp "redis:$BACKUP_IN_CONTAINER" "$TMP_DIR/redis-backup.rdb"
test -s "$TMP_DIR/redis-backup.rdb"

echo "[3/4] Preparing a clean Redis container and restoring before its first start..."
# Create (but do not start) the container first. Starting an empty Redis and
# restarting it after copying the RDB can save an empty database on shutdown,
# overwriting the snapshot before Redis gets a chance to load it.
docker create --name "$RESTORE_CONTAINER" redis:7.4-alpine redis-server --appendonly no --dir /data --dbfilename dump.rdb >/dev/null
docker cp "$TMP_DIR/redis-backup.rdb" "$RESTORE_CONTAINER:/data/dump.rdb"
docker start "$RESTORE_CONTAINER" >/dev/null

ready=0
for _ in $(seq 1 30); do
  if docker exec "$RESTORE_CONTAINER" redis-cli ping 2>/dev/null | grep -qx PONG; then
    ready=1
    break
  fi
  sleep 1
done
if [ "$ready" -ne 1 ]; then
  echo "Restored Redis did not become ready. Container log:" >&2
  docker logs "$RESTORE_CONTAINER" >&2 || true
  exit 1
fi

echo "[4/4] Verifying restored data..."
restored="$(docker exec "$RESTORE_CONTAINER" redis-cli --raw GET "$SOURCE_KEY")"
if [ "$restored" != "$SOURCE_VALUE" ]; then
  echo "Restored value mismatch. Redis startup log:" >&2
  docker logs "$RESTORE_CONTAINER" >&2 || true
  exit 1
fi
echo "Backup snapshot and isolated restore: OK"
