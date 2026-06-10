export interface ToolRequestMeta {
  companyId?: unknown;
  issueId?: unknown;
  agentId?: unknown;
  runId?: unknown;
  requestedBy?: unknown;
  approvalId?: unknown;
}

export interface GatewaySuccessResponse {
  ok: true;
  tool: string;
  auditId: string | null;
  summary: string;
  data: Record<string, unknown>;
}

export interface GatewayErrorResponse {
  ok: false;
  tool: string;
  auditId: string | null;
  errorCode: string;
  errorMessage: string;
  retryable: boolean;
}

export type GatewayResponse = GatewaySuccessResponse | GatewayErrorResponse;

export interface HttpToolRequest {
  meta: ToolRequestMeta;
  request: {
    method: string;
    url: string;
    headers?: Record<string, unknown>;
    query?: Record<string, unknown>;
    json?: unknown;
    timeoutMs: number;
  };
  policy: {
    requiresApproval?: boolean;
    allowedHosts?: string[];
    redactResponseFields?: string[];
  };
}

export interface OpenApiInspectRequest {
  meta?: ToolRequestMeta;
  source: {
    url?: string;
    document?: unknown;
  };
  intent?: {
    operation?: string;
    keywords?: string[];
  };
}

export interface BrowserUseRunRequest {
  meta?: ToolRequestMeta;
  task?: unknown;
  allowedDomains?: unknown;
  sessionId?: unknown;
  model?: unknown;
  timeoutMs?: unknown;
  policy?: {
    requiresApproval?: unknown;
  };
  provider?: {
    apiKey?: unknown;
    baseUrl?: unknown;
    pollIntervalMs?: unknown;
  };
}

export type BrowserUnavailableRequest = unknown;

export interface AuditRecord {
  id: string;
  timestamp: string;
  tool: string;
  meta: unknown;
  target: string | null;
  requestSummary: string | null;
  approvalId: string | null;
  status: "ok" | "error";
  errorCode: string | null;
  resultSummary: string | null;
  data: unknown;
}

export interface AuditStoreRecordInput {
  tool: string;
  meta?: unknown;
  target?: string | null;
  requestSummary?: string | null;
  approvalId?: string | null;
  status: "ok" | "error";
  errorCode?: string | null;
  resultSummary?: string | null;
  data?: Record<string, unknown>;
}

export interface AuditStore {
  record(input: AuditStoreRecordInput): AuditRecord;
  listByRunId(runId: string): AuditRecord[];
  listAll(): AuditRecord[];
}

export interface BrowserUseRuntime {
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}

export interface ToolGatewayConfig {
  host?: string;
  port?: number;
  token?: string | null;
  auditStore?: AuditStore;
  browserUseRuntime?: BrowserUseRuntime;
}
