#!/usr/bin/env bash
set -euo pipefail

PAPERCLIP_CONTAINER="${PAPERCLIP_CONTAINER:-paperclip}"
GATEWAY_URL="${PAPERCLIP_TOOL_GATEWAY_URL:-http://paperclip-tool-gateway:39210}"
TOKEN="${PAPERCLIP_TOOL_GATEWAY_TOKEN:-}"

container_curl() {
  docker exec "$PAPERCLIP_CONTAINER" sh -lc 'if [ -x /usr/bin/curl ]; then /usr/bin/curl "$@"; else curl "$@"; fi' sh "$@"
}

auth_args=()
if [ -n "$TOKEN" ]; then
  auth_args=(-H "authorization: Bearer ${TOKEN}")
fi

echo "[tool-gateway-paperclip-http-adapter] health ${GATEWAY_URL}"
container_curl -fsS "${GATEWAY_URL}/health" | grep -q '"paperclip-tool-gateway"'

echo "[tool-gateway-paperclip-http-adapter] approval preview"
container_curl -fsS \
  "${auth_args[@]}" \
  -H 'content-type: application/json' \
  -d '{"meta":{"runId":"paperclip-smoke-run","issueId":"paperclip-smoke-issue"},"operation":{"tool":"http.request","summary":"Paperclip container smoke approval preview"}}' \
  "${GATEWAY_URL}/tools/approval/preview" | grep -q '"approval.preview"'

echo "[tool-gateway-paperclip-http-adapter] browser unavailable by design"
container_curl -sS \
  "${auth_args[@]}" \
  -H 'content-type: application/json' \
  -d '{"meta":{"runId":"paperclip-smoke-run"},"session":{}}' \
  "${GATEWAY_URL}/tools/browser/session" | grep -q '"browser_runtime_unavailable"'

echo "[tool-gateway-paperclip-http-adapter] pass"
