#!/usr/bin/env bash
set -euo pipefail

BASE_URL="${LOCAL_API_MODEL_BASE_URL:-http://127.0.0.1:28909/v1}"
MODEL="${LOCAL_API_MODEL_MODEL:-gemma-4-12B-it-Q4_K_M.gguf}"
API_KEY="${LOCAL_API_MODEL_API_KEY:-${OPENAI_API_KEY:-${GEMMA_API_KEY:-}}}"
TIMEOUT_SEC="${LOCAL_API_MODEL_TIMEOUT_SEC:-60}"

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
BASE_URL="${BASE_URL%/}"

fail() {
  printf '[local-api-model-smoke] FAIL: %s\n' "$*" >&2
  exit 1
}

info() {
  printf '[local-api-model-smoke] %s\n' "$*"
}

require_file_contains() {
  local file="$1"
  local pattern="$2"
  if ! rg -q "$pattern" "$ROOT_DIR/$file"; then
    fail "expected $file to contain $pattern"
  fi
}

curl_json() {
  local method="$1"
  local url="$2"
  local body="${3:-}"
  local args=(-fsS --max-time "$TIMEOUT_SEC" -X "$method" -H 'content-type: application/json')
  if [ -n "$API_KEY" ]; then
    args+=(-H "authorization: Bearer $API_KEY")
  fi
  if [ -n "$body" ]; then
    args+=(-d "$body")
  fi
  curl "${args[@]}" "$url"
}

if ! command -v rg >/dev/null 2>&1; then
  fail "rg is required for source registration checks"
fi
if ! command -v curl >/dev/null 2>&1; then
  fail "curl is required for API checks"
fi
if ! command -v node >/dev/null 2>&1; then
  fail "node is required for JSON checks"
fi

info "checking source registration"
require_file_contains server/src/adapters/builtin-adapter-types.ts 'local_api_model'
require_file_contains packages/shared/src/constants.ts 'local_api_model'
require_file_contains server/src/adapters/registry.ts 'localApiModelAdapter'
require_file_contains ui/src/adapters/registry.ts 'localApiModelUIAdapter'
require_file_contains ui/src/adapters/adapter-display-registry.ts 'Local API Model'

if [ -z "$API_KEY" ]; then
  info "no API key supplied; trying unauthenticated requests"
else
  info "API key supplied via environment"
fi

models_file="$(mktemp)"
chat_file="$(mktemp)"
trap 'rm -f "$models_file" "$chat_file"' EXIT

info "GET $BASE_URL/models"
curl_json GET "$BASE_URL/models" > "$models_file" || fail "models endpoint is not reachable"
node - "$models_file" "$MODEL" <<'NODE'
const fs = require('node:fs');
const file = process.argv[2];
const expected = process.argv[3];
const payload = JSON.parse(fs.readFileSync(file, 'utf8'));
const ids = Array.isArray(payload.data) ? payload.data.map((entry) => typeof entry === 'string' ? entry : entry?.id).filter(Boolean) : [];
if (ids.length === 0) throw new Error('models response did not include data[] ids');
if (!ids.includes(expected)) {
  console.log(`[local-api-model-smoke] model ids: ${ids.join(', ')}`);
  throw new Error(`expected model ${expected} in /models response`);
}
NODE

info "POST $BASE_URL/chat/completions"
request_body="$(node -e 'const model=process.argv[1]; process.stdout.write(JSON.stringify({model,messages:[{role:"system",content:"You are a smoke test assistant."},{role:"user",content:"只回复两个字：成功"}],max_tokens:32,temperature:0}));' "$MODEL")"
curl_json POST "$BASE_URL/chat/completions" "$request_body" > "$chat_file" || fail "chat completions endpoint is not reachable"
node - "$chat_file" <<'NODE'
const fs = require('node:fs');
const file = process.argv[2];
const payload = JSON.parse(fs.readFileSync(file, 'utf8'));
const content = payload.choices?.[0]?.message?.content ?? payload.choices?.[0]?.text ?? '';
if (typeof content !== 'string' || content.trim().length === 0) {
  throw new Error('chat response did not include assistant content');
}
console.log(`[local-api-model-smoke] assistant: ${content.trim().slice(0, 120)}`);
NODE

info "pass"
