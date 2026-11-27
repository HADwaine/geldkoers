#!/usr/bin/with-contenv bash
set -euo pipefail

mkdir -p /data /data/secrets
chmod 700 /data/secrets

if [ -f /data/options.json ]; then
  export SYNC_INTERVAL_HOURS="$(jq -r '.sync_interval_hours // 6' /data/options.json)"
  export HA_NOTIFY_TARGET="$(jq -r '.notify_target // "persistent_notification"' /data/options.json)"
  export MONTHLY_SUMMARY_HOUR="$(jq -r '.monthly_summary_hour // 9' /data/options.json)"
  export LOG_LEVEL="$(jq -r '.log_level // "info"' /data/options.json)"
fi

export HA_ADDON=true
export DATA_DIR=/data
export PORT=8099

exec node /app/dist/server/server/src/index.js
