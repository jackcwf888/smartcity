import { describe, expect, it } from "vitest";
import { createMemoryAuditStore } from "./audit-store.js";
import { executeHttpRequest, inspectOpenApi, previewApproval } from "./tools.js";

describe("tool execution", () => {
  it("requires approval for write HTTP requests when policy requires it", async () => {
    const result = await executeHttpRequest(
      {
        meta: { runId: "run-1" },
        request: { method: "POST", url: "https://api.example.com/register", json: {} },
        policy: { requiresApproval: true, allowedHosts: ["api.example.com"] },
      },
      createMemoryAuditStore(),
    );

    expect(result).toMatchObject({
      ok: false,
      tool: "http.request",
      errorCode: "approval_required",
    });
  });

  it("rejects HTTP targets outside the host allowlist", async () => {
    const result = await executeHttpRequest(
      {
        meta: { runId: "run-1", approvalId: "approved" },
        request: { method: "GET", url: "https://evil.example.com/users" },
        policy: { allowedHosts: ["api.example.com"] },
      },
      createMemoryAuditStore(),
    );

    expect(result).toMatchObject({
      ok: false,
      errorCode: "host_not_allowed",
    });
  });

  it("extracts candidate OpenAPI endpoints from an inline document", async () => {
    const result = await inspectOpenApi(
      {
        meta: { runId: "run-1" },
        source: {
          document: {
            openapi: "3.0.0",
            paths: {
              "/register": { post: { operationId: "registerUser" } },
              "/health": { get: { operationId: "health" } },
            },
          },
        },
        intent: { operation: "register_user", keywords: ["register", "signup"] },
      },
      createMemoryAuditStore(),
    );

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.errorMessage);
    expect(result.data).toMatchObject({ candidates: [{ path: "/register", method: "POST" }] });
  });

  it("creates approval previews", async () => {
    const result = await previewApproval({ meta: { runId: "run-1" }, operation: { tool: "http.request" } }, createMemoryAuditStore());
    expect(result).toMatchObject({ ok: true, tool: "approval.preview" });
  });
});
