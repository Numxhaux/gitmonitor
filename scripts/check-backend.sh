#!/usr/bin/env bash
set -u

TARGET_URL="${1:-${BACKEND_URL:-http://localhost:5000/}}"
LOG_FILE="${LOG_FILE:-/var/log/render-ping.log}"
MAX_TIME="${MAX_TIME:-45}"

TIMESTAMP="$(date -u '+%Y-%m-%dT%H:%M:%SZ')"
TMP_BODY="$(mktemp)"
trap 'rm -f "$TMP_BODY"' EXIT

METRICS=$(curl -sS -o "$TMP_BODY" -w "%{http_code} %{time_total}" --max-time "$MAX_TIME" "$TARGET_URL" 2>/dev/null)
CURL_EXIT=$?

if [ "$CURL_EXIT" -ne 0 ]; then
  LINE="$TIMESTAMP url=$TARGET_URL status=ERR curl_exit=$CURL_EXIT"
  echo "$LINE"
  [ -w "$(dirname "$LOG_FILE")" ] && echo "$LINE" >> "$LOG_FILE" 2>/dev/null || true
  exit 1
fi

HTTP_CODE="${METRICS%% *}"
TIME_TOTAL="${METRICS##* }"
BODY="$(tr -d '\r\n' < "$TMP_BODY")"

LINE="$TIMESTAMP url=$TARGET_URL status=$HTTP_CODE time=${TIME_TOTAL}s body=$BODY"
echo "$LINE"
[ -w "$(dirname "$LOG_FILE")" ] && echo "$LINE" >> "$LOG_FILE" 2>/dev/null || true

if [ "$HTTP_CODE" -ge 200 ] && [ "$HTTP_CODE" -lt 400 ]; then
  exit 0
fi

exit 1
