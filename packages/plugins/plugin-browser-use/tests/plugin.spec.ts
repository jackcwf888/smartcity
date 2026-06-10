import { describe, expect, it, vi } from "vitest";
import { createTestHarness } from "@paperclipai/plugin-sdk/testing";
import manifest, { TOOL_NAME } from "../src/manifest.js";
import plugin from "../src/worker.js";

describe("plugin-browser-use", () => {
  it("declares the Browser Use tool and required capabilities", () => {
    expect(manifest.capabilities).toContain("agent.tools.register");
    expect(manifest.capabilities).toContain("http.outbound");
    expect(manifest.capabilities).toContain("secrets.read-ref");
    expect(manifest.tools).toContainEqual(expect.objectContaining({
      name: TOOL_NAME,
      displayName: "Browser Use Run",
    }));
  });

  it("returns not_configured when required config is missing", async () => {
    const harness = createTestHarness({ manifest, config: {} });
    await plugin.definition.setup(harness.ctx);

    const result = await harness.executeTool(TOOL_NAME, {
      task: "Open example.com and read the title",
    }, {
      agentId: "agent-1",
      runId: "run-1",
      companyId: "company-1",
      projectId: "project-1",
    });

    expect(result).toMatchObject({
      error: "browser_use_not_configured",
      data: {
        missing: {
          gatewayBaseUrl: true,
          browserUseApiKeyRef: true,
        },
      },
    });
  });

  it("posts Browser Use tasks to the Tool Gateway when configured with a plain API key", async () => {
    const harness = createTestHarness({
      manifest,
      config: {
        gatewayBaseUrl: "http://paperclip-tool-gateway:39210",
        browserUseApiKeyRef: "bu_plain_test_key",
        gatewayToken: "tool-gateway-test-token",
      },
    });
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      expect(url).toBe("http://paperclip-tool-gateway:39210/tools/browser-use/run");
      expect(init?.method).toBe("POST");
      expect(init?.headers).toMatchObject({
        "content-type": "application/json",
        authorization: "Bearer tool-gateway-test-token",
      });
      expect(JSON.parse(String(init?.body))).toMatchObject({
        meta: {
          agentId: "agent-1",
          runId: "run-1",
          companyId: "company-1",
          projectId: "project-1",
        },
        task: "Open example.com and read the title",
        allowedDomains: ["example.com"],
        provider: {
          apiKey: "bu_plain_test_key",
        },
      });
      return new Response(JSON.stringify({
        ok: true,
        tool: "browser-use.run",
        auditId: "audit-1",
        summary: "Browser Use session session-1 finished with status idle",
        data: {
          providerSessionId: "session-1",
          status: "idle",
          output: "Example Domain",
        },
      }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });
    harness.ctx.http.fetch = fetchMock as typeof harness.ctx.http.fetch;

    await plugin.definition.setup(harness.ctx);

    const result = await harness.executeTool(TOOL_NAME, {
      task: "Open example.com and read the title",
      allowedDomains: ["example.com"],
    }, {
      agentId: "agent-1",
      runId: "run-1",
      companyId: "company-1",
      projectId: "project-1",
    });

    expect(result).toMatchObject({
      content: "Browser Use session session-1 finished with status idle",
      data: {
        auditId: "audit-1",
        tool: "browser-use.run",
        providerSessionId: "session-1",
        status: "idle",
        output: "Example Domain",
      },
    });
  });

  it("resolves UUID secret refs when present", async () => {
    const harness = createTestHarness({
      manifest,
      config: {
        gatewayBaseUrl: "http://paperclip-tool-gateway:39210",
        browserUseApiKeyRef: "123e4567-e89b-12d3-a456-426614174000",
        gatewayToken: "tool-gateway-test-token",
      },
    });
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      expect(JSON.parse(String(init?.body))).toMatchObject({
        provider: {
          apiKey: "resolved:123e4567-e89b-12d3-a456-426614174000",
        },
      });
      return new Response(JSON.stringify({
        ok: true,
        tool: "browser-use.run",
        auditId: "audit-2",
        summary: "Browser Use session session-2 finished with status idle",
        data: { providerSessionId: "session-2", status: "idle", output: "Example Domain" },
      }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });
    harness.ctx.http.fetch = fetchMock as typeof harness.ctx.http.fetch;

    await plugin.definition.setup(harness.ctx);

    const result = await harness.executeTool(TOOL_NAME, { task: "Open example.com" }, {
      agentId: "agent-2",
      runId: "run-2",
      companyId: "company-1",
      projectId: "project-1",
    });

    expect(result).toMatchObject({
      content: "Browser Use session session-2 finished with status idle",
      data: {
        auditId: "audit-2",
        tool: "browser-use.run",
        providerSessionId: "session-2",
        status: "idle",
        output: "Example Domain",
      },
    });
  });
});
