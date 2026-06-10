#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
COREPACK_BIN="${COREPACK_BIN:-/home/jack/.hermes/node/bin/corepack}"
HOST="${PAPERCLIP_TOOL_GATEWAY_HOST:-127.0.0.1}"
PORT="${PAPERCLIP_TOOL_GATEWAY_PORT:-39210}"
TOKEN="${PAPERCLIP_TOOL_GATEWAY_TOKEN:-tool-gateway-smoke-token}"
BASE_URL="http://${HOST}:${PORT}"
LOG_FILE="${TMPDIR:-/tmp}/paperclip-tool-gateway-smoke.log"

if [[ ! -x "$COREPACK_BIN" ]]; then
  if command -v corepack >/dev/null 2>&1; then
    COREPACK_BIN="$(command -v corepack)"
  else
    echo "[tool-gateway-smoke] corepack not found" >&2
    exit 1
  fi
fi

cd "$ROOT_DIR"

echo "[tool-gateway-smoke] typecheck"
"$COREPACK_BIN" pnpm --filter @paperclipai/tool-gateway typecheck

echo "[tool-gateway-smoke] test"
"$COREPACK_BIN" pnpm --filter @paperclipai/tool-gateway test

echo "[tool-gateway-smoke] start ${BASE_URL}"
"$COREPACK_BIN" pnpm --filter @paperclipai/tool-gateway build

PAPERCLIP_TOOL_GATEWAY_HOST="$HOST" \
PAPERCLIP_TOOL_GATEWAY_PORT="$PORT" \
PAPERCLIP_TOOL_GATEWAY_TOKEN="$TOKEN" \
  node packages/tool-gateway/dist/server.js >"$LOG_FILE" 2>&1 &
SERVER_PID="$!"
echo "[tool-gateway-smoke] pid ${SERVER_PID}"

cleanup() {
  kill "$SERVER_PID" >/dev/null 2>&1 || true
  wait "$SERVER_PID" >/dev/null 2>&1 || true
}
trap cleanup EXIT

for _ in $(seq 1 50); do
  if curl -fsS "${BASE_URL}/health" >/dev/null 2>&1; then
    break
  fi
  sleep 0.2
done

if ! curl -fsS "${BASE_URL}/health" >/dev/null 2>&1; then
  sed -n '1,120p' "$LOG_FILE" >&2 || true
  exit 1
fi

echo "[tool-gateway-smoke] health"
curl -fsS "${BASE_URL}/health" | grep -q '"paperclip-tool-gateway"'

echo "[tool-gateway-smoke] auth rejects missing token"
status="$(
  curl -sS -o /dev/null -w '%{http_code}' \
    -H 'content-type: application/json' \
    -d '{"meta":{"runId":"smoke-run"},"operation":{"tool":"http.request"}}' \
    "${BASE_URL}/tools/approval/preview"
)"
test "$status" = "401"

echo "[tool-gateway-smoke] approval preview"
curl -fsS \
  -H "authorization: Bearer ${TOKEN}" \
  -H 'content-type: application/json' \
  -d '{"meta":{"runId":"smoke-run","issueId":"smoke-issue"},"operation":{"tool":"http.request","summary":"Smoke approval preview"}}' \
  "${BASE_URL}/tools/approval/preview" | grep -q '"approval.preview"'

echo "[tool-gateway-smoke] openapi inspect"
curl -fsS \
  -H "authorization: Bearer ${TOKEN}" \
  -H 'content-type: application/json' \
  -d '{"meta":{"runId":"smoke-run"},"source":{"document":{"openapi":"3.0.0","paths":{"/register":{"post":{"operationId":"registerUser"}}}}},"intent":{"keywords":["register"]}}' \
  "${BASE_URL}/tools/openapi/inspect" | grep -q '"/register"'

echo "[tool-gateway-smoke] browser unavailable by design"
curl -sS \
  -H "authorization: Bearer ${TOKEN}" \
  -H 'content-type: application/json' \
  -d '{"meta":{"runId":"smoke-run"},"session":{}}' \
  "${BASE_URL}/tools/browser/session" | grep -q '"browser_runtime_unavailable"'

echo "[tool-gateway-smoke] audit"
curl -fsS \
  -H "authorization: Bearer ${TOKEN}" \
  "${BASE_URL}/runs/smoke-run/audit" | grep -q '"records"'

echo "[tool-gateway-smoke] pass"
