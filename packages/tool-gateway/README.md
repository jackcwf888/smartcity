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
