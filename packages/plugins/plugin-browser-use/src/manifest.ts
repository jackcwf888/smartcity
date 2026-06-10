import type { PaperclipPluginManifestV1 } from "@paperclipai/plugin-sdk";

export const PLUGIN_ID = "paperclip-browser-use";
export const TOOL_NAME = "browser-use-run";

const manifest: PaperclipPluginManifestV1 = {
  id: PLUGIN_ID,
  apiVersion: 1,
  version: "0.1.0",
  displayName: "Browser Use",
  description: "Paperclip plugin that exposes Browser Use-backed browser execution as an agent tool. Configure it with a Browser Use API key, a Tool Gateway token, or a future UUID secret ref.",
  author: "Paperclip",
  categories: ["automation"],
  capabilities: [
    "agent.tools.register",
    "http.outbound",
    "secrets.read-ref",
  ],
  instanceConfigSchema: {
    type: "object",
    properties: {
      gatewayBaseUrl: {
        type: "string",
        title: "Tool Gateway Base URL",
        default: "http://paperclip-tool-gateway:39210",
        description: "Base URL for the local Tool Gateway that will proxy Browser Use requests.",
      },
      browserUseApiKeyRef: {
        type: "string",
        title: "Browser Use API Key Reference",
        default: "",
        description: "Paperclip secret reference name for the Browser Use API key.",
      },
      gatewayToken: {
        type: "string",
        title: "Tool Gateway Bearer Token",
        default: "",
        description: "Bearer token required by the local Tool Gateway when calling Browser Use.",
      },
    },
  },
  tools: [
    {
      name: TOOL_NAME,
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
  ],
  entrypoints: {
    worker: "./dist/worker.js",
  },
};

export default manifest;
