#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
COMPOSE_FILE="$ROOT_DIR/packages/tool-gateway/docker-compose.yml"
HOST="${PAPERCLIP_TOOL_GATEWAY_HOST:-127.0.0.1}"
PORT="${PAPERCLIP_TOOL_GATEWAY_PORT:-39210}"
TOKEN="${PAPERCLIP_TOOL_GATEWAY_TOKEN:-tool-gateway-browser-use-smoke-token}"
RUN_ID="${BROWSER_USE_SMOKE_RUN_ID:-browser-use-smoke-run}"
BASE_URL="http://${HOST}:${PORT}"
TASK="${BROWSER_USE_SMOKE_TASK:-Open https://example.com and return only the page title as plain text.}"
ALLOWED_DOMAIN="${BROWSER_USE_SMOKE_ALLOWED_DOMAIN:-example.com}"

if [[ -z "${BROWSER_USE_API_KEY:-}" ]]; then
  echo "[tool-gateway-browser-use-smoke] BROWSER_USE_API_KEY is required" >&2
  exit 1
fi

cd "$ROOT_DIR"

echo "[tool-gateway-browser-use-smoke] build and restart docker service"
BROWSER_USE_API_KEY="$BROWSER_USE_API_KEY" \
BROWSER_USE_BASE_URL="${BROWSER_USE_BASE_URL:-https://api.browser-use.com/api/v3}" \
PAPERCLIP_TOOL_GATEWAY_TOKEN="$TOKEN" \
PAPERCLIP_TOOL_GATEWAY_PORT="$PORT" \
PAPERCLIP_TOOL_GATEWAY_BIND="$HOST" \
  docker compose -f "$COMPOSE_FILE" up -d --build tool-gateway

for _ in $(seq 1 60); do
  if curl -fsS "$BASE_URL/health" >/dev/null 2>&1; then
    break
  fi
  sleep 1
done

health_response="$(curl -fsS "$BASE_URL/health")"
echo "$health_response" | grep -q '"service":"paperclip-tool-gateway"'
echo "$health_response" | grep -q '"browser":"configured"'

echo "[tool-gateway-browser-use-smoke] invoke browser-use.run"
request_body="$(cat <<JSON
{"meta":{"runId":"$RUN_ID","issueId":"browser-use-smoke-issue"},"task":"$TASK","allowedDomains":["$ALLOWED_DOMAIN"]}
JSON
)"
response="$(curl -fsS \
  -H "authorization: Bearer $TOKEN" \
  -H 'content-type: application/json' \
  -d "$request_body" \
  "$BASE_URL/tools/browser-use/run")"

echo "$response" | grep -q '"ok":true'
echo "$response" | grep -q '"tool":"browser-use.run"'
echo "$response" | grep -Eq '"status":"(idle|completed|done|stopped)"'

audit_response="$(curl -fsS \
  -H "authorization: Bearer $TOKEN" \
  "$BASE_URL/runs/$RUN_ID/audit")"

echo "$audit_response" | grep -q '"browser-use.run"'

echo "[tool-gateway-browser-use-smoke] pass"
