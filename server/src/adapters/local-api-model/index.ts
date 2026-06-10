import type { AdapterConfigSchema, AdapterModel, ServerAdapterModule } from "../types.js";
import { execute } from "./execute.js";
import { normalizeBaseUrl } from "./base-url.js";
import { testEnvironment } from "./test.js";

const DEFAULT_BASE_URL = "http://127.0.0.1:28909/v1";
const DOCKER_GATEWAY_HINT = "If Paperclip runs in Docker, localhost will be rewritten to the configured host gateway when PAPERCLIP_LOCAL_API_HOST_GATEWAY is set.";
const DEFAULT_MODELS: AdapterModel[] = [
  { id: "gemma-4-12B-it-Q4_K_M.gguf", label: "Gemma 4 12B (local)" },
];

let cachedModels: { expiresAt: number; models: AdapterModel[] } | null = null;

function dedupeModels(models: AdapterModel[]): AdapterModel[] {
  const seen = new Set<string>();
  const result: AdapterModel[] = [];
  for (const model of models) {
    const id = model.id.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    result.push({ id, label: model.label.trim() || id });
  }
  return result;
}

async function fetchModels(baseUrl = DEFAULT_BASE_URL): Promise<AdapterModel[]> {
  const response = await fetch(`${normalizeBaseUrl(baseUrl)}/models`);
  if (!response.ok) return [];
  const payload = await response.json() as { data?: unknown };
  const data = Array.isArray(payload.data) ? payload.data : [];
  return dedupeModels(data.map((entry) => {
    if (typeof entry === "string") return { id: entry, label: entry };
    if (entry && typeof entry === "object") {
      const record = entry as Record<string, unknown>;
      const id = typeof record.id === "string" ? record.id : "";
      return { id, label: id };
    }
    return { id: "", label: "" };
  }));
}

async function loadModels(options: { refresh?: boolean } = {}): Promise<AdapterModel[]> {
  if (!options.refresh && cachedModels && cachedModels.expiresAt > Date.now()) {
    return cachedModels.models;
  }
  const fetched = await fetchModels().catch(() => []);
  const models = dedupeModels([...fetched, ...DEFAULT_MODELS]);
  cachedModels = { models, expiresAt: Date.now() + 60_000 };
  return models;
}

export async function listModels(): Promise<AdapterModel[]> {
  return loadModels();
}

export async function refreshModels(): Promise<AdapterModel[]> {
  return loadModels({ refresh: true });
}

export function getConfigSchema(): AdapterConfigSchema {
  return {
    fields: [
      {
        key: "baseUrl",
        label: "Base URL",
        type: "text",
        default: DEFAULT_BASE_URL,
        hint: `OpenAI-compatible endpoint root, for example http://127.0.0.1:28909/v1. ${DOCKER_GATEWAY_HINT}`,
        required: true,
      },
      {
        key: "apiKey",
        label: "API key",
        type: "text",
        hint: "Optional bearer token for the local API. You can also use env.OPENAI_API_KEY or env.LOCAL_API_MODEL_API_KEY.",
        required: false,
      },
      {
        key: "instructionsFilePath",
        label: "Agent instructions file",
        type: "text",
        hint: "Absolute path to AGENTS.md. Managed instructions will set this automatically after agent creation.",
      },
      {
        key: "temperature",
        label: "Temperature",
        type: "number",
        default: 0.2,
        hint: "Sampling temperature sent to /chat/completions.",
      },
      {
        key: "maxTokens",
        label: "Max tokens",
        type: "number",
        default: 0,
        hint: "Optional max_tokens limit. Use 0 to omit it.",
      },
    ],
  };
}

export const localApiModelAdapter: ServerAdapterModule = {
  type: "local_api_model",
  execute,
  testEnvironment,
  models: DEFAULT_MODELS,
  listModels,
  refreshModels,
  supportsLocalAgentJwt: true,
  supportsInstructionsBundle: true,
  instructionsPathKey: "instructionsFilePath",
  requiresMaterializedRuntimeSkills: false,
  getConfigSchema,
  agentConfigurationDoc: `# local_api_model configuration

Adapter: local_api_model

Use this adapter to call a local or LAN OpenAI-compatible API.

Core fields:
- baseUrl: OpenAI-compatible /v1 endpoint root, default ${DEFAULT_BASE_URL}
- localhost/127.0.0.1 is automatically rewritten to the Docker host gateway when PAPERCLIP_LOCAL_API_HOST_GATEWAY is set
- model: model id passed to /chat/completions
- apiKey, env.OPENAI_API_KEY, or env.LOCAL_API_MODEL_API_KEY: optional bearer token
- temperature: optional sampling temperature
- maxTokens: optional max_tokens value
- instructionsFilePath: managed AGENTS.md path
`,
};
