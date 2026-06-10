import { describe, expect, it, vi } from "vitest";
import type { PaperclipPluginManifestV1 } from "@paperclipai/shared";
import { createPluginToolDispatcher } from "../services/plugin-tool-dispatcher.js";

function buildManifest(): PaperclipPluginManifestV1 {
  return {
    id: "paperclip.browser-use",
    name: "Browser Use",
    version: "0.1.0",
    apiVersion: 1,
    description: "Browser Use plugin",
    manifestVersion: 1,
    capabilities: ["agent.tools.register"],
    tools: [
      {
        name: "browser-use-run",
        displayName: "Browser Use Run",
        description: "Run a Browser Use task",
        parametersSchema: {
          type: "object",
          properties: {
            task: { type: "string" },
          },
          required: ["task"],
          additionalProperties: false,
        },
      },
    ],
  } as PaperclipPluginManifestV1;
}

describe("plugin tool dispatcher", () => {
  it("preserves the database plugin id when registering local plugin tools", async () => {
    const call = vi.fn().mockResolvedValue({ content: [{ type: "text", text: "ok" }] });
    const workerManager = {
      isRunning: vi.fn().mockReturnValue(true),
      call,
    } as any;

    const dispatcher = createPluginToolDispatcher({ workerManager });
    dispatcher.registerPluginTools(
      "paperclip-browser-use",
      buildManifest(),
      "8998ec79-e5a2-43fc-b583-f8d65b9e029b",
    );

    const result = await dispatcher.executeTool(
      "paperclip-browser-use:browser-use-run",
      { task: "open example.com" },
      {
        agentId: "da806b44-584a-4ffc-b788-deeb1979784a",
        runId: "1f1e36b2-6124-48f6-bc49-c6c370ff7747",
        companyId: "00a66c8f-e80b-4900-a955-04089e3c7d71",
        projectId: "16ebaabf-6d88-4c4e-8989-8e7e2c65cd0d",
      },
    );

    expect(workerManager.isRunning).toHaveBeenCalledWith("8998ec79-e5a2-43fc-b583-f8d65b9e029b");
    expect(call).toHaveBeenCalledWith(
      "8998ec79-e5a2-43fc-b583-f8d65b9e029b",
      "executeTool",
      {
        toolName: "browser-use-run",
        parameters: { task: "open example.com" },
        runContext: {
          agentId: "da806b44-584a-4ffc-b788-deeb1979784a",
          runId: "1f1e36b2-6124-48f6-bc49-c6c370ff7747",
          companyId: "00a66c8f-e80b-4900-a955-04089e3c7d71",
          projectId: "16ebaabf-6d88-4c4e-8989-8e7e2c65cd0d",
        },
      },
    );
    expect(result.pluginId).toBe("paperclip-browser-use");
    expect(result.toolName).toBe("browser-use-run");
  });
});
