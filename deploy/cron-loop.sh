#!/bin/sh
set -eu
: "${APP_BASE_URL:?APP_BASE_URL is required}"
: "${CRON_SECRET:?CRON_SECRET is required}"
while true; do
  for path in /api/cron/check-gallery /api/cron/final-report /api/cron/manager-meal-reminder /api/cron/notify-open /api/cron/reminder-ladder; do
    curl --fail --silent --show-error --max-time 25 -H "Authorization: Bearer ${CRON_SECRET}" "${APP_BASE_URL}${path}" || true
  done
  sleep "${CRON_INTERVAL_SECONDS:-60}"
done
