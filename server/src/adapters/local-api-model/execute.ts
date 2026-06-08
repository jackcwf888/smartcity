import fs from "node:fs/promises";
import path from "node:path";
import type { AdapterExecutionContext, AdapterExecutionResult, UsageSummary } from "../types.js";
import {
  asNumber,
  asString,
  parseObject,
  renderTemplate,
} from "../utils.js";
import {
  DEFAULT_PAPERCLIP_AGENT_PROMPT_TEMPLATE,
  joinPromptSections,
  renderPaperclipWakePrompt,
} from "@paperclipai/adapter-utils/server-utils";

const DEFAULT_BASE_URL = "http://127.0.0.1:28909/v1";
const DEFAULT_MODEL = "gemma-4-12B-it-Q4_K_M.gguf";
const DEFAULT_TIMEOUT_SEC = 300;

type OpenAiChatMessage = {
  role: "system" | "user" | "assistant";
  content: string;
};

type OpenAiChatResponse = {
  choices?: Array<{
    message?: { content?: unknown };
    text?: unknown;
    finish_reason?: unknown;
  }>;
  usage?: {
    prompt_tokens?: unknown;
    completion_tokens?: unknown;
    input_tokens?: unknown;
    output_tokens?: unknown;
  };
  model?: unknown;
  error?: { message?: unknown; type?: unknown; code?: unknown };
};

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

async function readInstructions(config: Record<string, unknown>, onLog: AdapterExecutionContext["onLog"]): Promise<string> {
  const instructionsFilePath = asString(config.instructionsFilePath, "").trim();
  if (!instructionsFilePath) return "";
  try {
    const content = await fs.readFile(instructionsFilePath, "utf8");
    const trimmed = content.trim();
    if (!trimmed) return "";
    return [
      trimmed,
      "",
      `The above agent instructions were loaded from ${instructionsFilePath}. Treat relative references as relative to ${path.dirname(instructionsFilePath)}.`
    ].join("\n");
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    await onLog("stderr", `[local-api-model] Could not read instructions file ${instructionsFilePath}: ${reason}\n`);
    return "";
  }
}

function usageFromResponse(value: OpenAiChatResponse): UsageSummary | undefined {
  const usage = value.usage;
  if (!usage) return undefined;
  const inputTokens = Number(usage.prompt_tokens ?? usage.input_tokens ?? 0);
  const outputTokens = Number(usage.completion_tokens ?? usage.output_tokens ?? 0);
  if (!Number.isFinite(inputTokens) && !Number.isFinite(outputTokens)) return undefined;
  return {
    inputTokens: Number.isFinite(inputTokens) ? inputTokens : 0,
    outputTokens: Number.isFinite(outputTokens) ? outputTokens : 0,
  };
}

function readAssistantText(value: OpenAiChatResponse): string {
  const choice = value.choices?.[0];
  const content = choice?.message?.content ?? choice?.text;
  if (typeof content === "string") return content.trim();
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === "string") return part;
        if (part && typeof part === "object" && "text" in part) {
          const text = (part as { text?: unknown }).text;
          return typeof text === "string" ? text : "";
        }
        return "";
      })
      .join("\n")
      .trim();
  }
  return "";
}

function buildPrompt(ctx: AdapterExecutionContext, instructions: string): string {
  const promptTemplate = asString(ctx.config.promptTemplate, DEFAULT_PAPERCLIP_AGENT_PROMPT_TEMPLATE);
  const templateData = {
    agentId: ctx.agent.id,
    companyId: ctx.agent.companyId,
    runId: ctx.runId,
    company: { id: ctx.agent.companyId },
    agent: ctx.agent,
    run: { id: ctx.runId, source: "on_demand" },
    context: ctx.context,
  };
  const renderedPrompt = renderTemplate(promptTemplate, templateData);
  const wakePrompt = renderPaperclipWakePrompt(ctx.context.paperclipWake, {
    resumedSession: Boolean(ctx.runtime.sessionParams || ctx.runtime.sessionId),
  });
  const sessionHandoff = asString(ctx.context.paperclipSessionHandoffMarkdown, "").trim();
  return joinPromptSections([
    instructions,
    wakePrompt,
    sessionHandoff,
    renderedPrompt,
  ]);
}

function buildMessages(prompt: string): OpenAiChatMessage[] {
  return [
    {
      role: "system",
      content: "You are running inside Paperclip as a local OpenAI-compatible model adapter. Follow the prompt exactly and return concise, actionable progress.",
    },
    { role: "user", content: prompt },
  ];
}

export async function execute(ctx: AdapterExecutionContext): Promise<AdapterExecutionResult> {
  const { config, onLog, onMeta } = ctx;
  const baseUrl = normalizeBaseUrl(config.baseUrl);
  const model = asString(config.model, DEFAULT_MODEL).trim() || DEFAULT_MODEL;
  const apiKey = resolveApiKey(config);
  const timeoutSec = asNumber(config.timeoutSec, DEFAULT_TIMEOUT_SEC);
  const temperature = asNumber(config.temperature, 0.2);
  const maxTokens = asNumber(config.maxTokens, 0);
  const url = `${baseUrl}/chat/completions`;

  const instructions = await readInstructions(config, onLog);
  const prompt = buildPrompt(ctx, instructions);
  const body: Record<string, unknown> = {
    model,
    messages: buildMessages(prompt),
    temperature,
  };
  if (maxTokens > 0) body.max_tokens = maxTokens;

  await onMeta?.({
    adapterType: "local_api_model",
    command: `POST ${url}`,
    prompt,
    promptMetrics: {
      promptChars: prompt.length,
      instructionsChars: instructions.length,
    },
    context: { baseUrl, model },
  });

  const controller = new AbortController();
  const timeoutMs = timeoutSec > 0 ? timeoutSec * 1000 : 0;
  const timer = timeoutMs > 0 ? setTimeout(() => controller.abort(), timeoutMs) : null;

  try {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
      },
      body: JSON.stringify(body),
      ...(timer ? { signal: controller.signal } : {}),
    });

    const rawText = await response.text();
    let parsed: OpenAiChatResponse;
    try {
      parsed = rawText ? JSON.parse(rawText) as OpenAiChatResponse : {};
    } catch {
      parsed = {};
    }

    if (!response.ok) {
      const message = typeof parsed.error?.message === "string"
        ? parsed.error.message
        : rawText.slice(0, 500) || response.statusText;
      return {
        exitCode: null,
        signal: null,
        timedOut: false,
        errorMessage: `Local API model request failed with HTTP ${response.status}: ${message}`,
        errorCode: "local_api_model_http_error",
        resultJson: { status: response.status, error: message },
        provider: "local_api_model",
        model,
      };
    }

    const message = readAssistantText(parsed);
    if (!message) {
      return {
        exitCode: null,
        signal: null,
        timedOut: false,
        errorMessage: "Local API model response did not include assistant content.",
        errorCode: "local_api_model_empty_response",
        resultJson: { raw: parsed },
        provider: "local_api_model",
        model,
      };
    }

    await onLog("stdout", `${message}\n`);
    return {
      exitCode: 0,
      signal: null,
      timedOut: false,
      usage: usageFromResponse(parsed),
      provider: "local_api_model",
      model: typeof parsed.model === "string" && parsed.model ? parsed.model : model,
      summary: message.split(/\r?\n/).find((line) => line.trim().length > 0)?.trim() ?? message.slice(0, 200),
      resultJson: {
        message,
        model: typeof parsed.model === "string" && parsed.model ? parsed.model : model,
      },
    };
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      return {
        exitCode: null,
        signal: null,
        timedOut: true,
        errorMessage: `Local API model request timed out after ${timeoutSec}s`,
        errorCode: "timeout",
        provider: "local_api_model",
        model,
      };
    }
    throw error;
  } finally {
    if (timer) clearTimeout(timer);
  }
}
