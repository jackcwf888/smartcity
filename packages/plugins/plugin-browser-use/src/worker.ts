import { definePlugin, runWorker, type PluginContext, type ToolResult } from "@paperclipai/plugin-sdk";
import { PLUGIN_ID, TOOL_NAME } from "./manifest.js";

const HEALTHY_MESSAGE = "Browser Use plugin skeleton ready";

const UUID_SECRET_REF_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

interface GatewayResponse {
  ok: boolean;
  tool: string;
  auditId: string | null;
  summary?: string;
  data?: Record<string, unknown>;
  errorCode?: string;
  errorMessage?: string;
  retryable?: boolean;
}

function readString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function readAllowedDomains(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((entry) => readString(entry)).filter(Boolean);
}

function isUuidSecretRef(value: string): boolean {
  return UUID_SECRET_REF_PATTERN.test(value);
}

async function resolveBrowserUseApiKey(ctx: PluginContext, value: string): Promise<string> {
  if (!value) return "";
  if (isUuidSecretRef(value)) {
    return ctx.secrets.resolve(value);
  }
  return value;
}

async function readPluginConfig(ctx: PluginContext) {
  const config = await ctx.config.get();
  return {
    gatewayBaseUrl: readString(config?.gatewayBaseUrl),
    browserUseApiKeyRef: readString(config?.browserUseApiKeyRef),
    gatewayToken: readString(config?.gatewayToken),
  };
}

async function invokeGateway(ctx: PluginContext, input: {
  gatewayBaseUrl: string;
  gatewayToken: string;
  browserUseApiKey: string;
  task: string;
  allowedDomains: string[];
  runCtx: { agentId: string; runId: string; companyId: string; projectId: string };
}): Promise<ToolResult> {
  const apiKey = input.browserUseApiKey;
  const response = await ctx.http.fetch(`${input.gatewayBaseUrl}/tools/browser-use/run`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${input.gatewayToken}`,
    },
    body: JSON.stringify({
      meta: input.runCtx,
      task: input.task,
      allowedDomains: input.allowedDomains,
      provider: {
        apiKey,
      },
    }),
  });

  const gatewayResponse = await response.json() as GatewayResponse;
  if (!response.ok || !gatewayResponse.ok) {
    return {
      error: gatewayResponse.errorCode ?? gatewayResponse.errorMessage ?? `gateway_http_${response.status}`,
      data: {
        auditId: gatewayResponse.auditId ?? null,
        tool: gatewayResponse.tool ?? "browser-use.run",
        retryable: gatewayResponse.retryable ?? false,
        errorMessage: gatewayResponse.errorMessage ?? "Browser Use gateway request failed",
      },
    };
  }

  return {
    content: gatewayResponse.summary ?? "Browser Use task completed",
    data: {
      auditId: gatewayResponse.auditId,
      tool: gatewayResponse.tool,
      ...(gatewayResponse.data ?? {}),
    },
  };
}

const plugin = definePlugin({
  async setup(ctx) {
    ctx.logger.info(`${PLUGIN_ID} plugin setup`);

    ctx.tools.register(
      TOOL_NAME,
      {
        displayName: "Browser Use Run",
        description: "Run a bounded browser automation task through the Browser Use integration.",
        parametersSchema: {
          type: "object",
          properties: {
            task: { type: "string" },
            allowedDomains: {
              type: "array",
              items: { type: "string" },
            },
            mode: {
              type: "string",
              enum: ["run"],
              default: "run",
            },
          },
          required: ["task"],
        },
      },
      async (params, runCtx): Promise<ToolResult> => {
        const payload = params as Record<string, unknown>;
        const task = readString(payload.task);
        if (!task) {
          return { error: "browser_use_invalid_request: task is required" };
        }

        const config = await readPluginConfig(ctx);
        if (!config.gatewayBaseUrl || !config.browserUseApiKeyRef || !config.gatewayToken) {
          return {
            error: "browser_use_not_configured",
            data: {
              missing: {
                gatewayBaseUrl: !config.gatewayBaseUrl,
                browserUseApiKeyRef: !config.browserUseApiKeyRef,
                gatewayToken: !config.gatewayToken,
              },
            },
          };
        }

        const browserUseApiKey = await resolveBrowserUseApiKey(ctx, config.browserUseApiKeyRef);

        return invokeGateway(ctx, {
          gatewayBaseUrl: config.gatewayBaseUrl,
          gatewayToken: config.gatewayToken,
          browserUseApiKey,
          task,
          allowedDomains: readAllowedDomains(payload.allowedDomains),
          runCtx,
        });
      },
    );
  },

  async onHealth() {
    return { status: "ok", message: HEALTHY_MESSAGE };
  },
});

export default plugin;
runWorker(plugin, import.meta.url);
