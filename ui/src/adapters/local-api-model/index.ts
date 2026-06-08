import type { CreateConfigValues, TranscriptEntry, UIAdapterModule } from "../types";
import { SchemaConfigFields } from "../schema-config-fields";

function parseLocalApiModelStdoutLine(line: string, ts: string): TranscriptEntry[] {
  const text = line.replace(/\r?\n$/, "");
  if (!text) return [];
  return [{ kind: "assistant", ts, text }];
}

function buildLocalApiModelConfig(values: CreateConfigValues): Record<string, unknown> {
  const config: Record<string, unknown> = {};
  if (values.model?.trim()) config.model = values.model.trim();
  if (values.instructionsFilePath?.trim()) config.instructionsFilePath = values.instructionsFilePath.trim();
  if (values.promptTemplate?.trim()) config.promptTemplate = values.promptTemplate;
  if (values.command?.trim()) config.command = values.command.trim();
  if (values.thinkingEffort?.trim()) config.effort = values.thinkingEffort.trim();
  if (values.extraArgs?.trim()) {
    config.extraArgs = values.extraArgs.split(/\s+/).filter(Boolean);
  }
  if (values.adapterSchemaValues) {
    Object.assign(config, values.adapterSchemaValues);
  }
  if (values.envBindings && Object.keys(values.envBindings).length > 0) {
    config.env = values.envBindings;
  }
  return config;
}

export const localApiModelUIAdapter: UIAdapterModule = {
  type: "local_api_model",
  label: "Local API Model",
  parseStdoutLine: parseLocalApiModelStdoutLine,
  ConfigFields: SchemaConfigFields,
  buildAdapterConfig: buildLocalApiModelConfig,
};
