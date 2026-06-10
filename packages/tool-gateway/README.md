# Paperclip Tool Gateway

Local-only HTTP gateway for controlled external tool execution from Paperclip
agents.

The gateway is intended for SmartCityAgent-style workflows where one agent
designs an integration contract and another agent executes the contract through
auditable tools.

Default runtime:

```text
host: 127.0.0.1
port: 39210
```

## Tools

Initial tool surface:

```text
GET  /health
POST /tools/http/request
POST /tools/openapi/inspect
POST /tools/browser-use/run
POST /tools/browser/session
POST /tools/browser/act
POST /tools/browser/extract
POST /tools/approval/preview
GET  /runs/:runId/audit
```

The Browser Use endpoint is now the active browser automation route. The legacy
browser session/act/extract endpoints remain present but disabled until a
separate browser runtime is wired.

## Run

```sh
pnpm --filter @paperclipai/tool-gateway dev
```

Environment:

```text
PAPERCLIP_TOOL_GATEWAY_HOST=127.0.0.1
PAPERCLIP_TOOL_GATEWAY_PORT=39210
PAPERCLIP_TOOL_GATEWAY_TOKEN=optional-shared-token
BROWSER_USE_API_KEY=bu_...
BROWSER_USE_BASE_URL=https://api.browser-use.com/api/v3
```

When `PAPERCLIP_TOOL_GATEWAY_TOKEN` is set, all routes except `/health` require:

```text
Authorization: Bearer <token>
```

## Local Docker

Build and run the gateway as an isolated local service:

```sh
cd packages/tool-gateway
docker compose up -d --build
curl http://127.0.0.1:39210/health
```

The Compose file binds the service to `127.0.0.1:39210` so it is reachable
from the VPS host and local Paperclip adapters but not exposed publicly.

## Browser Use

`POST /tools/browser-use/run` accepts a bounded browser task and forwards it to
Browser Use Cloud API v3. The gateway creates a session, polls until terminal
status, and stores the result in audit logs.

Example request:

```json
{
  "meta": {
    "runId": "run-1",
    "issueId": "issue-1",
    "approvalId": "approval-1"
  },
  "task": "Open https://example.com and return only the page title",
  "allowedDomains": ["example.com"],
  "policy": {
    "requiresApproval": false
  }
}
```

Example success fields:

```json
{
  "ok": true,
  "tool": "browser-use.run",
  "data": {
    "provider": "browser-use",
    "providerSessionId": "session-123",
    "liveUrl": "https://...",
    "status": "idle",
    "output": "Example Domain"
  }
}
```

Run the real integration smoke against Browser Use with:

```sh
BROWSER_USE_API_KEY=bu_... scripts/smoke/tool-gateway-browser-use.sh
```

## Paperclip HTTP Adapter

Until a dedicated `tool_gateway` adapter is added, configure the existing
Paperclip HTTP adapter to call the gateway.

When the adapter runs inside the Paperclip container, use `http://paperclip-tool-gateway:39210`, not `127.0.0.1`.

```json
{
  "url": "http://paperclip-tool-gateway:39210/tools/approval/preview",
  "method": "POST",
  "headers": {
    "authorization": "Bearer <gateway-token>"
  },
  "payloadTemplate": {
    "requestedBy": "paperclip-http-adapter"
  },
  "timeoutMs": 30000
}
```

See `examples/paperclip-http-adapter-config.json` for a concrete template.

## Safety Defaults

- Bind to localhost by default.
- Require approval metadata for mutating HTTP methods when
  `policy.requiresApproval` is true.
- Enforce `policy.allowedHosts` when supplied.
- Redact secrets from audit records and responses.
- Keep legacy browser runtime endpoints disabled until a separate runtime is
  explicitly configured.

## Example HTTP Tool Call

```json
{
  "meta": {
    "companyId": "company-id",
    "issueId": "issue-id",
    "agentId": "agent-id",
    "runId": "run-id",
    "approvalId": "approval-id-if-required"
  },
  "request": {
    "method": "POST",
    "url": "https://api.example.com/register",
    "json": { "email": "user@example.com" }
  },
  "policy": {
    "requiresApproval": true,
    "allowedHosts": ["api.example.com"]
  }
}
```
```json
{
  "ok": false,
  "errorCode": "browser_runtime_unavailable"
}
```

This remains intentional for the legacy `/tools/browser/*` endpoints. Browser
Use is the active browser route in phase 3.
