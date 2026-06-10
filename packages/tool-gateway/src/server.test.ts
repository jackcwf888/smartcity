import { afterEach, describe, expect, it } from "vitest";
import type http from "node:http";
import { createMemoryAuditStore } from "./audit-store.js";
import { startToolGatewayServer } from "./server.js";
import type { BrowserUseRuntime, ToolGatewayConfig } from "./types.js";

const servers: http.Server[] = [];

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise<void>((resolve, reject) => {
          server.close((error) => (error ? reject(error) : resolve()));
        }),
    ),
  );
});

async function startTestServer(config: Partial<ToolGatewayConfig> = {}) {
  const started = startToolGatewayServer({
    host: "127.0.0.1",
    port: 0,
    auditStore: createMemoryAuditStore(),
    ...config,
  });
  servers.push(started.server);
  await new Promise<void>((resolve) => started.server.once("listening", resolve));
  const address = started.server.address();
  if (!address || typeof address === "string") throw new Error("Unexpected server address");
  return `http://127.0.0.1:${address.port}`;
}

describe("tool gateway server", () => {
  it("returns health", async () => {
    const baseUrl = await startTestServer();
    const res = await fetch(`${baseUrl}/health`);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, service: "paperclip-tool-gateway" });
  });

  it("reports unavailable browser runtime", async () => {
    const baseUrl = await startTestServer();
    const res = await fetch(`${baseUrl}/tools/browser/session`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ meta: { runId: "run-1" }, session: {} }),
    });
    expect(await res.json()).toMatchObject({ ok: false, errorCode: "browser_runtime_unavailable" });
  });

  it("runs the Browser Use route with an injected runtime", async () => {
    const browserUseRuntime: BrowserUseRuntime = {
      fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith("/sessions")) {
          expect(init?.method).toBe("POST");
          return new Response(JSON.stringify({ id: "session-1", status: "running" }), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        if (url.endsWith("/sessions/session-1")) {
          return new Response(JSON.stringify({
            id: "session-1",
            status: "idle",
            output: "Example Domain",
            live_url: "https://live.example.com/session-1",
          }), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        throw new Error(`Unexpected URL ${url}`);
      },
      sleep: async () => {},
    };

    const baseUrl = await startTestServer({ browserUseRuntime });
    const res = await fetch(`${baseUrl}/tools/browser-use/run`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        meta: { runId: "run-1" },
        task: "Open example.com and read the title",
        allowedDomains: ["example.com"],
        provider: { apiKey: "bu_test", baseUrl: "https://api.browser-use.com/api/v3", pollIntervalMs: 1 },
        timeoutMs: 5,
      }),
    });

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      ok: true,
      tool: "browser-use.run",
      data: {
        providerSessionId: "session-1",
        status: "idle",
        output: "Example Domain",
      },
    });
  });

  it("requires bearer auth when token is configured", async () => {
    const baseUrl = await startTestServer({ token: "secret-token" });
    const denied = await fetch(`${baseUrl}/tools/approval/preview`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ meta: { runId: "run-1" }, operation: { tool: "http.request" } }),
    });
    expect(denied.status).toBe(401);

    const allowed = await fetch(`${baseUrl}/tools/approval/preview`, {
      method: "POST",
      headers: { authorization: "Bearer secret-token", "content-type": "application/json" },
      body: JSON.stringify({ meta: { runId: "run-1" }, operation: { tool: "http.request" } }),
    });
    expect(allowed.status).toBe(200);
    expect(await allowed.json()).toMatchObject({ ok: true, tool: "approval.preview" });
  });
});
