#!/bin/sh
set -eu

: "${APP_BASE_URL:?APP_BASE_URL is required}"
: "${CRON_SECRET:?CRON_SECRET is required}"
: "${TZ:=Asia/Tehran}"
export TZ

echo "BenitaGold scheduler started (timezone: $TZ)"

while true; do
  hour="$(date +%H)"
  minute="$(date +%M)"

  # The endpoint itself enforces the 18:00-23:59 Tehran window and uses
  # an idempotency key per 15-minute slot. Calling it each minute also
  # recovers naturally if this container restarts mid-slot.
  curl --fail --silent --show-error --max-time 25 \
    -H "Authorization: Bearer ${CRON_SECRET}" \
    "${APP_BASE_URL}/api/cron/manager-meal-reminder" || true

  # The individual-order final report is due at 09:00 Tehran, when the
  # overnight order window closes. Rechecking during the 09:00 hour is safe:
  # the endpoint atomically claims and archives the report after success.
  if [ "$hour" = "09" ]; then
    curl --fail --silent --show-error --max-time 25 \
      -H "Authorization: Bearer ${CRON_SECRET}" \
      "${APP_BASE_URL}/api/cron/final-report" || true
  fi

  sleep "${CRON_INTERVAL_SECONDS:-60}"
done
