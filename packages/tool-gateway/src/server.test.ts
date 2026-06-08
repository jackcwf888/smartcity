import { afterEach, describe, expect, it } from "vitest";
import type http from "node:http";
import { createMemoryAuditStore } from "./audit-store.js";
import { startToolGatewayServer } from "./server.js";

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

async function startTestServer() {
  const started = startToolGatewayServer({ host: "127.0.0.1", port: 0, auditStore: createMemoryAuditStore() });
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
});
