import { describe, expect, it, vi } from "vitest";
import { createMemoryAuditStore } from "./audit-store.js";
import { executeBrowserUseRun, executeHttpRequest, inspectOpenApi, previewApproval } from "./tools.js";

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

  it("returns not_configured when Browser Use API key is missing", async () => {
    const result = await executeBrowserUseRun(
      {
        meta: { runId: "run-1" },
        task: "Open example.com and read the title",
      },
      createMemoryAuditStore(),
      { fetch: vi.fn(), sleep: async () => {} },
    );

    expect(result).toMatchObject({
      ok: false,
      tool: "browser-use.run",
      errorCode: "browser_use_not_configured",
    });
  });

  it("runs a read-only Browser Use task through the cloud API", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/sessions")) {
        expect(init?.method).toBe("POST");
        expect(init?.headers).toMatchObject({ "X-Browser-Use-API-Key": "bu_test" });
        expect(JSON.parse(String(init?.body))).toMatchObject({
          task: "Open example.com and read the title",
          allowed_domains: ["example.com"],
        });
        return new Response(JSON.stringify({
          id: "session-1",
          status: "running",
          live_url: "https://live.example.com/session-1",
        }), { status: 200, headers: { "content-type": "application/json" } });
      }

      if (url.endsWith("/sessions/session-1")) {
        return new Response(JSON.stringify({
          id: "session-1",
          status: "idle",
          output: "The page title is Example Domain",
          live_url: "https://live.example.com/session-1",
        }), { status: 200, headers: { "content-type": "application/json" } });
      }

      throw new Error(`Unexpected URL ${url}`);
    });

    const result = await executeBrowserUseRun(
      {
        meta: { runId: "run-1" },
        task: "Open example.com and read the title",
        allowedDomains: ["example.com"],
        provider: {
          apiKey: "bu_test",
          baseUrl: "https://api.browser-use.com/api/v3",
          pollIntervalMs: 1,
        },
        timeoutMs: 5,
      },
      createMemoryAuditStore(),
      {
        fetch: fetchMock as typeof fetch,
        sleep: async () => {},
      },
    );

    expect(result).toMatchObject({
      ok: true,
      tool: "browser-use.run",
      data: {
        provider: "browser-use",
        providerSessionId: "session-1",
        liveUrl: "https://live.example.com/session-1",
        status: "idle",
        output: "The page title is Example Domain",
        allowedDomains: ["example.com"],
      },
    });
  });
});
