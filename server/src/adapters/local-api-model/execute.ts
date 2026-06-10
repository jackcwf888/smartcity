import fs from "node:fs/promises";
import path from "node:path";
import type { AdapterExecutionContext, AdapterExecutionResult, UsageSummary } from "../types.js";
import {
  asNumber,
  asString,
  parseObject,
  renderTemplate,
} from "../utils.js";
import { normalizeBaseUrl } from "./base-url.js";
import {
  DEFAULT_PAPERCLIP_AGENT_PROMPT_TEMPLATE,
  joinPromptSections,
  renderPaperclipWakePrompt,
} from "@paperclipai/adapter-utils/server-utils";

const DEFAULT_MODEL = "gemma-4-12B-it-Q4_K_M.gguf";
const DEFAULT_TIMEOUT_SEC = 300;
const PAPERCLIP_ACTIONS_FENCE_RE = /```paperclip-actions\s*([\s\S]*?)```/i;
const PAPERCLIP_ACTION_PROTOCOL = [
  "Paperclip action protocol:",
  "When you need to mutate Paperclip issue state, append exactly one fenced code block labelled `paperclip-actions` containing strict JSON.",
  "Supported actions:",
  "- create_child_issue: { type, title, description?, assigneeAgentId?, assigneeUserId?, status?, priority?, acceptanceCriteria?, blockParentUntilDone? }",
  "- update_current_issue: { type, status?, blockedByIssueIds?, assigneeAgentId?, assigneeUserId?, comment?, resume?, reopen? }",
  "You may reference the most recently created child issue id with the literal string `$last_child_issue_id` inside `blockedByIssueIds`.",
  "Put all human-facing narrative outside the fenced JSON block.",
].join("\n");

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

type CreateChildIssueAction = {
  type: "create_child_issue";
  title: string;
  description?: string | null;
  assigneeAgentId?: string | null;
  assigneeUserId?: string | null;
  status?: string;
  priority?: string;
  acceptanceCriteria?: string[];
  blockParentUntilDone?: boolean;
};

type UpdateCurrentIssueAction = {
  type: "update_current_issue";
  status?: string;
  blockedByIssueIds?: string[];
  assigneeAgentId?: string | null;
  assigneeUserId?: string | null;
  comment?: string;
  resume?: boolean;
  reopen?: boolean;
};

type PaperclipAction = CreateChildIssueAction | UpdateCurrentIssueAction;

type ParsedPaperclipActions = {
  actions: PaperclipAction[];
  cleanMessage: string;
  parseError: string | null;
};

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
    PAPERCLIP_ACTION_PROTOCOL,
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

function normalizeStringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const items = value
    .map((entry) => (typeof entry === "string" ? entry.trim() : ""))
    .filter((entry) => entry.length > 0);
  return items.length > 0 ? items : [];
}

function parseAction(value: unknown): PaperclipAction | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const type = asString(record.type, "").trim();
  if (type === "create_child_issue") {
    const title = asString(record.title, "").trim();
    if (!title) return null;
    const acceptanceCriteria = normalizeStringArray(record.acceptanceCriteria);
    return {
      type,
      title,
      description: record.description === null ? null : asString(record.description, "").trim() || undefined,
      assigneeAgentId: record.assigneeAgentId === null ? null : asString(record.assigneeAgentId, "").trim() || undefined,
      assigneeUserId: record.assigneeUserId === null ? null : asString(record.assigneeUserId, "").trim() || undefined,
      status: asString(record.status, "").trim() || undefined,
      priority: asString(record.priority, "").trim() || undefined,
      acceptanceCriteria,
      blockParentUntilDone: record.blockParentUntilDone === true,
    };
  }
  if (type === "update_current_issue") {
    return {
      type,
      status: asString(record.status, "").trim() || undefined,
      blockedByIssueIds: normalizeStringArray(record.blockedByIssueIds),
      assigneeAgentId: record.assigneeAgentId === null ? null : asString(record.assigneeAgentId, "").trim() || undefined,
      assigneeUserId: record.assigneeUserId === null ? null : asString(record.assigneeUserId, "").trim() || undefined,
      comment: asString(record.comment, "").trim() || undefined,
      resume: record.resume === true,
      reopen: record.reopen === true,
    };
  }
  return null;
}

function parsePaperclipActions(message: string): ParsedPaperclipActions {
  const match = message.match(PAPERCLIP_ACTIONS_FENCE_RE);
  const cleanMessage = message.replace(PAPERCLIP_ACTIONS_FENCE_RE, "").trim();
  if (!match) {
    return { actions: [], cleanMessage, parseError: null };
  }

  const raw = match[1]?.trim() ?? "";
  if (!raw) {
    return { actions: [], cleanMessage, parseError: "paperclip-actions block was empty" };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return { actions: [], cleanMessage, parseError: `paperclip-actions JSON parse failed: ${reason}` };
  }

  const container = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === "object" && Array.isArray((parsed as Record<string, unknown>).actions)
      ? (parsed as Record<string, unknown>).actions as unknown[]
      : null;
  if (!container) {
    return { actions: [], cleanMessage, parseError: "paperclip-actions JSON must be an array or an object with an actions array" };
  }

  const actions = container
    .map((entry) => parseAction(entry))
    .filter((entry): entry is PaperclipAction => entry !== null);
  if (actions.length === 0) {
    return { actions: [], cleanMessage, parseError: "paperclip-actions JSON did not contain any supported actions" };
  }

  return { actions, cleanMessage, parseError: null };
}

function resolvePaperclipApiBaseUrl(): string {
  const explicit = process.env.PAPERCLIP_API_URL?.trim();
  if (explicit) return explicit.replace(/\/+$/, "");
  const port = process.env.PORT?.trim() || "3100";
  return `http://127.0.0.1:${port}/api`;
}

function resolveCurrentIssueId(ctx: AdapterExecutionContext): string {
  const direct = asString(ctx.context.issueId, "").trim() || asString(ctx.context.taskId, "").trim();
  if (direct) return direct;
  const wake = parseObject(ctx.context.paperclipWake);
  const issue = parseObject(wake.issue);
  return asString(issue.id, "").trim();
}

function substituteIssueIds(values: string[] | undefined, lastChildIssueId: string | null): string[] | undefined {
  if (!values) return undefined;
  const resolved = values
    .map((value) => value === "$last_child_issue_id" ? (lastChildIssueId ?? "") : value)
    .map((value) => value.trim())
    .filter((value) => value.length > 0);
  return resolved;
}

async function paperclipApiRequest(
  url: string,
  method: "POST" | "PATCH",
  authToken: string,
  body: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const response = await fetch(url, {
    method,
    headers: {
      authorization: `Bearer ${authToken}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });

  const rawText = await response.text();
  let parsed: Record<string, unknown> = {};
  try {
    parsed = rawText ? JSON.parse(rawText) as Record<string, unknown> : {};
  } catch {
    parsed = {};
  }

  if (!response.ok) {
    const reason = asString(parsed.error, "").trim() || rawText.slice(0, 500) || response.statusText;
    throw new Error(`${method} ${url} failed with HTTP ${response.status}: ${reason}`);
  }

  return parsed;
}

async function executePaperclipActions(
  ctx: AdapterExecutionContext,
  actions: PaperclipAction[],
): Promise<Array<Record<string, unknown>>> {
  const issueId = resolveCurrentIssueId(ctx);
  if (!issueId) {
    throw new Error("paperclip-actions require context.issueId or paperclipWake.issue.id");
  }
  if (!ctx.authToken) {
    throw new Error("paperclip-actions require authToken support on the adapter context");
  }

  const baseUrl = resolvePaperclipApiBaseUrl();
  const summaries: Array<Record<string, unknown>> = [];
  let lastChildIssueId: string | null = null;

  for (const action of actions) {
    if (action.type === "create_child_issue") {
      const body: Record<string, unknown> = {
        title: action.title,
      };
      if (action.description !== undefined) body.description = action.description;
      if (action.assigneeAgentId !== undefined) body.assigneeAgentId = action.assigneeAgentId;
      if (action.assigneeUserId !== undefined) body.assigneeUserId = action.assigneeUserId;
      if (action.status) body.status = action.status;
      if (action.priority) body.priority = action.priority;
      if (action.acceptanceCriteria !== undefined) body.acceptanceCriteria = action.acceptanceCriteria;
      if (action.blockParentUntilDone) body.blockParentUntilDone = true;
      const created = await paperclipApiRequest(`${baseUrl}/issues/${issueId}/children`, "POST", ctx.authToken, body);
      lastChildIssueId = asString(created.id, "").trim() || null;
      summaries.push({
        type: action.type,
        issueId: lastChildIssueId,
        title: asString(created.title, action.title),
        identifier: asString(created.identifier, "").trim() || null,
      });
      await ctx.onLog("stdout", `[paperclip] Created child issue ${asString(created.identifier, lastChildIssueId ?? action.title)}\n`);
      continue;
    }

    const blockedByIssueIds = substituteIssueIds(action.blockedByIssueIds, lastChildIssueId);
    const body: Record<string, unknown> = {};
    if (action.status) body.status = action.status;
    if (blockedByIssueIds !== undefined) body.blockedByIssueIds = blockedByIssueIds;
    if (action.assigneeAgentId !== undefined) body.assigneeAgentId = action.assigneeAgentId;
    if (action.assigneeUserId !== undefined) body.assigneeUserId = action.assigneeUserId;
    if (action.comment) body.comment = action.comment;
    if (action.resume) body.resume = true;
    if (action.reopen) body.reopen = true;
    const updated = await paperclipApiRequest(`${baseUrl}/issues/${issueId}`, "PATCH", ctx.authToken, body);
    summaries.push({
      type: action.type,
      issueId,
      status: asString(updated.status, "").trim() || null,
      blockedByIssueIds,
    });
    await ctx.onLog("stdout", `[paperclip] Updated issue ${asString(updated.identifier, issueId)}\n`);
  }

  return summaries;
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

    const { actions, cleanMessage, parseError } = parsePaperclipActions(message);
    if (parseError) {
      await onLog("stderr", `[local-api-model] ${parseError}\n`);
    }

    let actionResults: Array<Record<string, unknown>> = [];
    if (actions.length > 0) {
      try {
        actionResults = await executePaperclipActions(ctx, actions);
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        return {
          exitCode: null,
          signal: null,
          timedOut: false,
          errorMessage: `Paperclip action execution failed: ${reason}`,
          errorCode: "local_api_model_action_failed",
          provider: "local_api_model",
          model,
          resultJson: {
            message: cleanMessage,
            actions,
            actionError: reason,
          },
        };
      }
    }

    if (cleanMessage) {
      await onLog("stdout", `${cleanMessage}\n`);
    }
    return {
      exitCode: 0,
      signal: null,
      timedOut: false,
      usage: usageFromResponse(parsed),
      provider: "local_api_model",
      model: typeof parsed.model === "string" && parsed.model ? parsed.model : model,
      summary: cleanMessage.split(/\r?\n/).find((line) => line.trim().length > 0)?.trim() ?? cleanMessage.slice(0, 200),
      resultJson: {
        message: cleanMessage,
        model: typeof parsed.model === "string" && parsed.model ? parsed.model : model,
        actions: actionResults,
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
