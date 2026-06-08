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
POST /tools/browser/session
POST /tools/browser/act
POST /tools/browser/extract
POST /tools/approval/preview
GET  /runs/:runId/audit
```

The browser endpoints are intentionally present but disabled until a Stagehand
runtime is wired. This keeps the API contract stable without pretending browser
automation is ready.

## Run

```sh
pnpm --filter @paperclipai/tool-gateway dev
```

Environment:

```text
PAPERCLIP_TOOL_GATEWAY_HOST=127.0.0.1
PAPERCLIP_TOOL_GATEWAY_PORT=39210
PAPERCLIP_TOOL_GATEWAY_TOKEN=optional-shared-token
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
- Keep browser automation disabled until a runtime is explicitly configured.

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

This is intentional in phase 2. Browser automation should only be enabled after
the Stagehand runtime is deployed and covered by approval/audit tests.
