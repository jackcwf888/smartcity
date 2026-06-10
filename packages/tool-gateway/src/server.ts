import http from "node:http";
import { createMemoryAuditStore } from "./audit-store.js";
import {
  browserUnavailable,
  executeBrowserUseRun,
  executeHttpRequest,
  inspectOpenApi,
  previewApproval,
} from "./tools.js";
import type { AuditStore, BrowserUseRuntime, GatewayResponse, ToolGatewayConfig } from "./types.js";

const DEFAULT_HOST = "127.0.0.1";
const DEFAULT_PORT = 39210;
const MAX_BODY_BYTES = 1024 * 1024;

interface HandlerOptions {
  auditStore?: AuditStore;
  token?: string | null;
  browserUseRuntime?: BrowserUseRuntime;
}

function sendJson(res: http.ServerResponse, statusCode: number, body: unknown) {
  const payload = JSON.stringify(body);
  res.writeHead(statusCode, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(payload),
  });
  res.end(payload);
}

function parseBody(req: http.IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.byteLength;
      if (size > MAX_BODY_BYTES) {
        reject(new Error("Request body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("error", reject);
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8").trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error("Invalid JSON body"));
      }
    });
  });
}

function requireBearer(req: http.IncomingMessage, token: string | null | undefined): boolean {
  if (!token || req.url === "/health") return true;
  return req.headers.authorization === `Bearer ${token}`;
}

function makeError(tool: string, errorCode: string, errorMessage: string, retryable = false): GatewayResponse {
  return {
    ok: false,
    tool,
    auditId: null,
    errorCode,
    errorMessage,
    retryable,
  };
}

function getRunIdFromPath(pathname: string): string | null {
  const match = pathname.match(/^\/runs\/([^/]+)\/audit$/);
  return match ? decodeURIComponent(match[1]) : null;
}

async function dispatch(
  pathname: string,
  body: unknown,
  auditStore: AuditStore,
  browserUseRuntime?: BrowserUseRuntime,
): Promise<GatewayResponse> {
  switch (pathname) {
    case "/tools/http/request":
      return executeHttpRequest(body, auditStore);
    case "/tools/openapi/inspect":
      return inspectOpenApi(body, auditStore);
    case "/tools/approval/preview":
      return previewApproval(body, auditStore);
    case "/tools/browser-use/run":
      return executeBrowserUseRun(body, auditStore, browserUseRuntime);
    case "/tools/browser/session":
      return browserUnavailable("browser.session", body, auditStore);
    case "/tools/browser/act":
      return browserUnavailable("browser.act", body, auditStore);
    case "/tools/browser/extract":
      return browserUnavailable("browser.extract", body, auditStore);
    default:
      return makeError("gateway", "not_found", `No route for ${pathname}`);
  }
}

export function createToolGatewayHandler(options: HandlerOptions = {}) {
  const auditStore = options.auditStore ?? createMemoryAuditStore();

  return async (req: http.IncomingMessage, res: http.ServerResponse) => {
    try {
      const url = new URL(req.url ?? "/", "http://localhost");

      if (!requireBearer(req, options.token)) {
        sendJson(res, 401, makeError("gateway", "unauthorized", "Missing or invalid bearer token"));
        return;
      }

      if (req.method === "GET" && url.pathname === "/health") {
        sendJson(res, 200, {
          ok: true,
          service: "paperclip-tool-gateway",
          stagehand: "not_configured",
          browser: process.env.BROWSER_USE_API_KEY ? "configured" : "not_configured",
        });
        return;
      }

      if (req.method === "GET") {
        const runId = getRunIdFromPath(url.pathname);
        if (runId) {
          sendJson(res, 200, {
            ok: true,
            tool: "audit.getRun",
            auditId: null,
            summary: `Audit records for run ${runId}`,
            data: {
              records: auditStore.listByRunId(runId),
            },
          });
          return;
        }
      }

      if (req.method !== "POST") {
        sendJson(res, 405, makeError("gateway", "method_not_allowed", "Only GET and POST are supported"));
        return;
      }

      const response = await dispatch(url.pathname, await parseBody(req), auditStore, options.browserUseRuntime);
      sendJson(res, response.ok ? 200 : 400, response);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown gateway error";
      sendJson(res, 500, makeError("gateway", "internal_error", message));
    }
  };
}

export function startToolGatewayServer(config: ToolGatewayConfig = {}) {
  const host = config.host ?? process.env.PAPERCLIP_TOOL_GATEWAY_HOST ?? DEFAULT_HOST;
  const port = config.port ?? Number(process.env.PAPERCLIP_TOOL_GATEWAY_PORT ?? DEFAULT_PORT);
  const token = config.token ?? process.env.PAPERCLIP_TOOL_GATEWAY_TOKEN ?? null;
  const auditStore = config.auditStore ?? createMemoryAuditStore();
  const server = http.createServer(createToolGatewayHandler({
    auditStore,
    token,
    browserUseRuntime: config.browserUseRuntime,
  }));
  server.listen(port, host);
  return { server, host, port };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { host, port } = startToolGatewayServer();
  console.log(`paperclip-tool-gateway listening on http://${host}:${port}`);
}
