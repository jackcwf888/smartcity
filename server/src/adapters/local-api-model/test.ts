import type {
  AdapterEnvironmentCheck,
  AdapterEnvironmentTestContext,
  AdapterEnvironmentTestResult,
} from "../types.js";
import { asNumber, asString, parseObject } from "../utils.js";

const DEFAULT_BASE_URL = "http://127.0.0.1:28909/v1";
const DEFAULT_MODEL = "gemma-4-12B-it-Q4_K_M.gguf";

function normalizeBaseUrl(raw: unknown): string {
  const value = asString(raw, DEFAULT_BASE_URL).trim() || DEFAULT_BASE_URL;
  return value.replace(/\/+$/, "");
}

function resolveApiKey(config: Record<string, unknown>): string {
  const direct = asString(config.apiKey, "").trim();
  if (direct) return direct;
  const env = parseObject(config.env) as Record<string, unknown>;
  return (
    asString(env.OPENAI_API_KEY, "").trim() ||
    asString(env.LOCAL_API_MODEL_API_KEY, "").trim() ||
    asString(env.API_KEY, "").trim()
  );
}

function summarizeStatus(checks: AdapterEnvironmentCheck[]): AdapterEnvironmentTestResult["status"] {
  if (checks.some((check) => check.level === "error")) return "fail";
  if (checks.some((check) => check.level === "warn")) return "warn";
  return "pass";
}

export async function testEnvironment(ctx: AdapterEnvironmentTestContext): Promise<AdapterEnvironmentTestResult> {
  const config = parseObject(ctx.config);
  const checks: AdapterEnvironmentCheck[] = [];
  const baseUrl = normalizeBaseUrl(config.baseUrl);
  const model = asString(config.model, DEFAULT_MODEL).trim() || DEFAULT_MODEL;
  const apiKey = resolveApiKey(config);
  const timeoutSec = asNumber(config.timeoutSec, 30);

  checks.push({
    code: "local_api_model_base_url_configured",
    level: "info",
    message: `Base URL: ${baseUrl}`,
  });
  checks.push({
    code: "local_api_model_model_configured",
    level: "info",
    message: `Configured model: ${model}`,
  });
  checks.push({
    code: apiKey ? "local_api_model_api_key_present" : "local_api_model_api_key_absent",
    level: apiKey ? "info" : "warn",
    message: apiKey ? "API key is configured." : "No API key configured; continuing because some local APIs do not require one.",
    hint: apiKey ? undefined : "Set OPENAI_API_KEY or LOCAL_API_MODEL_API_KEY in Environment variables if the local API requires authentication.",
  });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(1, timeoutSec) * 1000);
  try {
    const response = await fetch(`${baseUrl}/models`, {
      headers: apiKey ? { authorization: `Bearer ${apiKey}` } : {},
      signal: controller.signal,
    });
    if (response.ok) {
      checks.push({
        code: "local_api_model_models_reachable",
        level: "info",
        message: "The local API /models endpoint is reachable.",
      });
    } else {
      checks.push({
        code: "local_api_model_models_http_error",
        level: "warn",
        message: `The local API /models endpoint returned HTTP ${response.status}.`,
        hint: "The adapter can still run if /chat/completions is available and the configured model is valid.",
      });
    }
  } catch (error) {
    checks.push({
      code: "local_api_model_models_unreachable",
      level: "error",
      message: error instanceof Error ? error.message : "The local API /models endpoint is unreachable.",
      hint: "Verify the service is running and baseUrl points to an OpenAI-compatible /v1 endpoint.",
    });
  } finally {
    clearTimeout(timer);
  }

  return {
    adapterType: ctx.adapterType,
    status: summarizeStatus(checks),
    checks,
    testedAt: new Date().toISOString(),
  };
}
