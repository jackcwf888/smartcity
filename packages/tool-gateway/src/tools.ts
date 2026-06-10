import { randomUUID } from "node:crypto";
import { redactDeep } from "./redaction.js";
import type {
  AuditStore,
  BrowserUnavailableRequest,
  BrowserUseRunRequest,
  BrowserUseRuntime,
  GatewayResponse,
  HttpToolRequest,
  OpenApiInspectRequest,
  ToolRequestMeta,
} from "./types.js";

const WRITE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const DEFAULT_BROWSER_USE_BASE_URL = "https://api.browser-use.com/api/v3";
const DEFAULT_BROWSER_USE_POLL_INTERVAL_MS = 2000;
const DEFAULT_BROWSER_USE_TIMEOUT_MS = 120000;
const TERMINAL_BROWSER_USE_STATUSES = new Set(["idle", "stopped", "error", "timed_out", "completed", "done", "failed"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function asMeta(value: unknown): ToolRequestMeta {
  return isRecord(value) ? value : {};
}

function readMeta(input: unknown): ToolRequestMeta {
  return isRecord(input) ? asMeta(input.meta) : {};
}

function responseFromAudit(
  ok: boolean,
  tool: string,
  auditStore: AuditStore,
  input: {
    meta?: ToolRequestMeta;
    target?: string | null;
    requestSummary?: string | null;
    approvalId?: string | null;
    resultSummary?: string | null;
    data?: Record<string, unknown>;
    errorCode?: string | null;
    errorMessage?: string | null;
    retryable?: boolean;
  },
): GatewayResponse {
  const audit = auditStore.record({
    tool,
    meta: input.meta ?? {},
    target: input.target ?? null,
    requestSummary: input.requestSummary ?? null,
    approvalId: input.approvalId ?? null,
    status: ok ? "ok" : "error",
    errorCode: input.errorCode ?? null,
    resultSummary: input.resultSummary ?? input.errorMessage ?? null,
    data: input.data ?? {},
  });

  if (!ok) {
    return {
      ok: false,
      tool,
      auditId: audit.id,
      errorCode: input.errorCode ?? "tool_error",
      errorMessage: input.errorMessage ?? "Tool execution failed",
      retryable: input.retryable ?? false,
    };
  }

  return {
    ok: true,
    tool,
    auditId: audit.id,
    summary: input.resultSummary ?? `${tool} completed`,
    data: input.data ?? {},
  };
}

function readString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function readNumber(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function readStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : [];
}

function normalizeMethod(value: unknown): string {
  return readString(value, "GET").toUpperCase();
}

function isWriteMethod(method: string): boolean {
  return WRITE_METHODS.has(method.toUpperCase());
}

function resolveHeaders(rawHeaders: unknown): Record<string, string> {
  if (!isRecord(rawHeaders)) return {};
  const headers: Record<string, string> = {};
  for (const [key, value] of Object.entries(rawHeaders)) {
    if (typeof value === "string") {
      headers[key] = value;
    } else if (isRecord(value) && typeof value.value === "string") {
      headers[key] = value.value;
    } else if (isRecord(value) && typeof value.secretRef === "string") {
      headers[key] = `[secret:${value.secretRef}]`;
    }
  }
  return headers;
}

function buildUrl(rawUrl: string, query: unknown): URL {
  const url = new URL(rawUrl);
  if (isRecord(query)) {
    for (const [key, value] of Object.entries(query)) {
      if (value == null) continue;
      url.searchParams.set(key, String(value));
    }
  }
  return url;
}

function parseHttpToolRequest(input: unknown): HttpToolRequest | null {
  if (!isRecord(input) || !isRecord(input.request)) return null;
  const request = input.request;
  const url = readString(request.url);
  if (!url) return null;

  return {
    meta: readMeta(input),
    request: {
      method: normalizeMethod(request.method),
      url,
      headers: isRecord(request.headers) ? request.headers : {},
      query: isRecord(request.query) ? request.query : {},
      json: request.json,
      timeoutMs: readNumber(request.timeoutMs, 30000),
    },
    policy: isRecord(input.policy)
      ? {
          requiresApproval: input.policy.requiresApproval === true,
          allowedHosts: readStringArray(input.policy.allowedHosts),
          redactResponseFields: readStringArray(input.policy.redactResponseFields),
        }
      : {},
  };
}

function parseBrowserUseRunRequest(input: unknown): BrowserUseRunRequest | null {
  if (!isRecord(input)) return null;
  return {
    meta: readMeta(input),
    task: input.task,
    allowedDomains: input.allowedDomains,
    sessionId: input.sessionId,
    model: input.model,
    timeoutMs: input.timeoutMs,
    policy: isRecord(input.policy) ? { requiresApproval: input.policy.requiresApproval } : {},
    provider: isRecord(input.provider)
      ? {
          apiKey: input.provider.apiKey,
          baseUrl: input.provider.baseUrl,
          pollIntervalMs: input.provider.pollIntervalMs,
        }
      : {},
  };
}

async function readJsonBody(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function terminalBrowserUseStatus(status: string): boolean {
  return TERMINAL_BROWSER_USE_STATUSES.has(status.toLowerCase());
}

function browserUseOkStatus(status: string): boolean {
  const normalized = status.toLowerCase();
  return normalized !== "error" && normalized !== "timed_out" && normalized !== "failed";
}

export async function executeHttpRequest(input: unknown, auditStore: AuditStore): Promise<GatewayResponse> {
  const parsed = parseHttpToolRequest(input);
  const meta = readMeta(input);
  if (!parsed) {
    return responseFromAudit(false, "http.request", auditStore, {
      meta,
      errorCode: "invalid_request",
      errorMessage: "HTTP tool requires request.url",
    });
  }

  let url: URL;
  try {
    url = buildUrl(parsed.request.url, parsed.request.query);
  } catch {
    return responseFromAudit(false, "http.request", auditStore, {
      meta: parsed.meta,
      errorCode: "invalid_url",
      errorMessage: "HTTP tool request.url is invalid",
    });
  }

  if (parsed.policy.allowedHosts?.length && !parsed.policy.allowedHosts.includes(url.hostname)) {
    return responseFromAudit(false, "http.request", auditStore, {
      meta: parsed.meta,
      target: url.origin,
      errorCode: "host_not_allowed",
      errorMessage: `Host ${url.hostname} is not in policy.allowedHosts`,
    });
  }

  if (parsed.policy.requiresApproval && isWriteMethod(parsed.request.method) && !parsed.meta.approvalId) {
    return responseFromAudit(false, "http.request", auditStore, {
      meta: parsed.meta,
      target: url.origin,
      requestSummary: `${parsed.request.method} ${url.toString()}`,
      errorCode: "approval_required",
      errorMessage: "This HTTP write request requires approvalId",
    });
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), parsed.request.timeoutMs);
  try {
    const body = parsed.request.json === undefined ? undefined : JSON.stringify(parsed.request.json);
    const response = await fetch(url, {
      method: parsed.request.method,
      headers: {
        ...resolveHeaders(parsed.request.headers),
        ...(body ? { "content-type": "application/json" } : {}),
      },
      body,
      signal: controller.signal,
    });
    const text = await response.text();
    let responseBody: unknown = text;
    try {
      responseBody = text ? JSON.parse(text) : null;
    } catch {
      responseBody = text;
    }
    const redactedBody = redactDeep(responseBody);
    return responseFromAudit(response.ok, "http.request", auditStore, {
      meta: parsed.meta,
      target: url.origin,
      requestSummary: `${parsed.request.method} ${url.toString()}`,
      approvalId: typeof parsed.meta.approvalId === "string" ? parsed.meta.approvalId : null,
      resultSummary: `HTTP ${response.status} ${response.statusText}`,
      errorCode: response.ok ? null : "upstream_http_error",
      errorMessage: response.ok ? null : `Upstream returned HTTP ${response.status}`,
      retryable: response.status >= 500 || response.status === 429,
      data: {
        status: response.status,
        statusText: response.statusText,
        body: redactedBody,
      },
    });
  } catch (error) {
    return responseFromAudit(false, "http.request", auditStore, {
      meta: parsed.meta,
      target: url.origin,
      requestSummary: `${parsed.request.method} ${url.toString()}`,
      errorCode: error instanceof Error && error.name === "AbortError" ? "timeout" : "request_failed",
      errorMessage: error instanceof Error ? error.message : "HTTP request failed",
      retryable: true,
    });
  } finally {
    clearTimeout(timeout);
  }
}

function getOpenApiDocument(input: OpenApiInspectRequest): unknown {
  return input.source.document;
}

function methodEntries(pathValue: unknown): Array<{ method: string; operation: Record<string, unknown> }> {
  if (!isRecord(pathValue)) return [];
  return Object.entries(pathValue)
    .filter(([, operation]) => isRecord(operation))
    .map(([method, operation]) => ({ method: method.toUpperCase(), operation: operation as Record<string, unknown> }));
}

export async function inspectOpenApi(input: unknown, auditStore: AuditStore): Promise<GatewayResponse> {
  const meta = readMeta(input);
  if (!isRecord(input) || !isRecord(input.source)) {
    return responseFromAudit(false, "openapi.inspect", auditStore, {
      meta,
      errorCode: "invalid_request",
      errorMessage: "OpenAPI tool requires source.document or source.url",
    });
  }

  let document = getOpenApiDocument(input as unknown as OpenApiInspectRequest);
  if (!document && typeof input.source.url === "string") {
    const response = await fetch(input.source.url);
    document = await response.json();
  }

  if (!isRecord(document) || !isRecord(document.paths)) {
    return responseFromAudit(false, "openapi.inspect", auditStore, {
      meta,
      errorCode: "invalid_openapi_document",
      errorMessage: "OpenAPI document must contain a paths object",
    });
  }

  const keywords = isRecord(input.intent) ? readStringArray(input.intent.keywords) : [];
  const candidates = Object.entries(document.paths).flatMap(([path, pathValue]) => {
    return methodEntries(pathValue).flatMap(({ method, operation }) => {
      const haystack = `${path} ${String(operation.operationId ?? "")} ${String(operation.summary ?? "")}`.toLowerCase();
      const matched = keywords.length === 0 || keywords.some((keyword) => haystack.includes(keyword.toLowerCase()));
      return matched ? [{ path, method, operationId: operation.operationId ?? null, summary: operation.summary ?? null }] : [];
    });
  });

  return responseFromAudit(true, "openapi.inspect", auditStore, {
    meta,
    resultSummary: `Found ${candidates.length} candidate endpoint(s)`,
    data: { candidates },
  });
}

export async function previewApproval(input: unknown, auditStore: AuditStore): Promise<GatewayResponse> {
  const meta = readMeta(input);
  return responseFromAudit(true, "approval.preview", auditStore, {
    meta,
    resultSummary: "Approval preview created",
    data: {
      approvalRequired: true,
      previewId: `preview_${randomUUID()}`,
      operation: redactDeep(isRecord(input) ? input.operation ?? {} : {}),
    },
  });
}

export async function executeBrowserUseRun(
  input: unknown,
  auditStore: AuditStore,
  runtime: BrowserUseRuntime = {},
): Promise<GatewayResponse> {
  const parsed = parseBrowserUseRunRequest(input);
  const meta = readMeta(input);
  if (!parsed) {
    return responseFromAudit(false, "browser-use.run", auditStore, {
      meta,
      errorCode: "invalid_request",
      errorMessage: "Browser Use run requires a task payload",
    });
  }

  const task = readString(parsed.task);
  if (!task) {
    return responseFromAudit(false, "browser-use.run", auditStore, {
      meta: parsed.meta,
      errorCode: "invalid_request",
      errorMessage: "Browser Use run requires task",
    });
  }

  if (parsed.policy?.requiresApproval === true && !parsed.meta?.approvalId) {
    return responseFromAudit(false, "browser-use.run", auditStore, {
      meta: parsed.meta,
      errorCode: "approval_required",
      errorMessage: "This Browser Use run requires approvalId",
      requestSummary: `Browser Use task: ${task}`,
    });
  }

  const apiKey = readString(parsed.provider?.apiKey) || readString(process.env.BROWSER_USE_API_KEY);
  if (!apiKey) {
    return responseFromAudit(false, "browser-use.run", auditStore, {
      meta: parsed.meta,
      errorCode: "browser_use_not_configured",
      errorMessage: "Browser Use API key is not configured",
    });
  }

  const baseUrl = readString(parsed.provider?.baseUrl) || readString(process.env.BROWSER_USE_BASE_URL) || DEFAULT_BROWSER_USE_BASE_URL;
  const pollIntervalMs = Math.max(1, readNumber(parsed.provider?.pollIntervalMs, DEFAULT_BROWSER_USE_POLL_INTERVAL_MS));
  const timeoutMs = Math.max(pollIntervalMs, readNumber(parsed.timeoutMs, DEFAULT_BROWSER_USE_TIMEOUT_MS));
  const maxPollAttempts = Math.max(1, Math.ceil(timeoutMs / pollIntervalMs));
  const fetchImpl = runtime.fetch ?? fetch;
  const sleep = runtime.sleep ?? (async (ms: number) => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });

  const target = baseUrl;
  const allowedDomains = readStringArray(parsed.allowedDomains);
  const createPayload: Record<string, unknown> = { task };
  if (allowedDomains.length) createPayload.allowed_domains = allowedDomains;
  const sessionId = readString(parsed.sessionId);
  if (sessionId) createPayload.session_id = sessionId;
  const model = readString(parsed.model);
  if (model) createPayload.model = model;

  try {
    const createResponse = await fetchImpl(`${baseUrl}/sessions`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "X-Browser-Use-API-Key": apiKey,
      },
      body: JSON.stringify(createPayload),
    });
    const createdBody = await readJsonBody(createResponse);
    if (!createResponse.ok) {
      return responseFromAudit(false, "browser-use.run", auditStore, {
        meta: parsed.meta,
        target,
        requestSummary: `Browser Use task: ${task}`,
        errorCode: "upstream_http_error",
        errorMessage: `Browser Use create session returned HTTP ${createResponse.status}`,
        retryable: createResponse.status >= 500 || createResponse.status === 429,
        data: {
          status: createResponse.status,
          body: redactDeep(createdBody),
        },
      });
    }

    const created = isRecord(createdBody) ? createdBody : {};
    const providerSessionId = readString(created.id) || readString(created.session_id);
    const liveUrl = readString(created.live_url) || readString(created.liveUrl) || null;
    if (!providerSessionId) {
      return responseFromAudit(false, "browser-use.run", auditStore, {
        meta: parsed.meta,
        target,
        requestSummary: `Browser Use task: ${task}`,
        errorCode: "invalid_upstream_response",
        errorMessage: "Browser Use create session response did not include a session id",
      });
    }

    let finalSession = created;
    let status = readString(created.status, "running");
    let attempts = 0;
    while (!terminalBrowserUseStatus(status) && attempts < maxPollAttempts) {
      attempts += 1;
      await sleep(pollIntervalMs);
      const statusResponse = await fetchImpl(`${baseUrl}/sessions/${encodeURIComponent(providerSessionId)}`, {
        method: "GET",
        headers: {
          "X-Browser-Use-API-Key": apiKey,
        },
      });
      const statusBody = await readJsonBody(statusResponse);
      if (!statusResponse.ok) {
        return responseFromAudit(false, "browser-use.run", auditStore, {
          meta: parsed.meta,
          target,
          requestSummary: `Browser Use task: ${task}`,
          errorCode: "upstream_http_error",
          errorMessage: `Browser Use get session returned HTTP ${statusResponse.status}`,
          retryable: statusResponse.status >= 500 || statusResponse.status === 429,
          data: {
            status: statusResponse.status,
            providerSessionId,
            body: redactDeep(statusBody),
          },
        });
      }
      finalSession = isRecord(statusBody) ? statusBody : {};
      status = readString(finalSession.status, status);
    }

    if (!terminalBrowserUseStatus(status)) {
      return responseFromAudit(false, "browser-use.run", auditStore, {
        meta: parsed.meta,
        target,
        requestSummary: `Browser Use task: ${task}`,
        errorCode: "timeout",
        errorMessage: `Browser Use session ${providerSessionId} did not finish within ${timeoutMs}ms`,
        retryable: true,
        data: {
          providerSessionId,
          status,
        },
      });
    }

    const output = redactDeep(isRecord(finalSession) ? finalSession.output ?? null : null);
    const effectiveLiveUrl = readString((finalSession as Record<string, unknown>).live_url) || readString((finalSession as Record<string, unknown>).liveUrl) || liveUrl;
    const ok = browserUseOkStatus(status);
    return responseFromAudit(ok, "browser-use.run", auditStore, {
      meta: parsed.meta,
      target,
      requestSummary: `Browser Use task: ${task}`,
      approvalId: typeof parsed.meta?.approvalId === "string" ? parsed.meta.approvalId : null,
      resultSummary: `Browser Use session ${providerSessionId} finished with status ${status}`,
      errorCode: ok ? null : "browser_use_failed",
      errorMessage: ok ? null : `Browser Use session ${providerSessionId} finished with status ${status}`,
      retryable: false,
      data: {
        provider: "browser-use",
        providerSessionId,
        liveUrl: effectiveLiveUrl || null,
        status,
        output,
        allowedDomains,
      },
    });
  } catch (error) {
    return responseFromAudit(false, "browser-use.run", auditStore, {
      meta: parsed.meta,
      target,
      requestSummary: `Browser Use task: ${task}`,
      errorCode: "request_failed",
      errorMessage: error instanceof Error ? error.message : "Browser Use request failed",
      retryable: true,
    });
  }
}

export async function browserUnavailable(
  tool: "browser.session" | "browser.act" | "browser.extract",
  input: BrowserUnavailableRequest,
  auditStore: AuditStore,
): Promise<GatewayResponse> {
  return responseFromAudit(false, tool, auditStore, {
    meta: readMeta(input),
    errorCode: "browser_runtime_unavailable",
    errorMessage: "Browser automation runtime is not configured yet. Wire Browser Use or another browser backend before using this tool.",
  });
}
