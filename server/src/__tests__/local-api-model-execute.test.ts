import { afterEach, describe, expect, it, vi } from "vitest";
import { execute } from "../adapters/local-api-model/execute.js";

describe("local_api_model execute", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    delete process.env.PAPERCLIP_API_URL;
    delete process.env.PORT;
  });

  it("creates a child issue and blocks the parent when paperclip-actions are returned", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({
        choices: [
          {
            message: {
              content: [
                {
                  text: [
                    "Delegated to the integration execution agent.",
                    "```paperclip-actions",
                    JSON.stringify({
                      actions: [
                        {
                          type: "create_child_issue",
                          title: "[Execution] Tool Gateway health check",
                          description: "Call the Tool Gateway health endpoint.",
                          assigneeAgentId: "43410f23-0f05-4b9b-9e90-dacd9ed276a8",
                          status: "todo",
                          blockParentUntilDone: true,
                        },
                        {
                          type: "update_current_issue",
                          status: "blocked",
                          blockedByIssueIds: ["$last_child_issue_id"],
                        },
                      ],
                    }),
                    "```",
                  ].join("\n"),
                },
              ],
            },
          },
        ],
        model: "gemma-4-12B-it-Q4_K_M.gguf",
      }), { status: 200, headers: { "content-type": "application/json" } }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        id: "child-1",
        identifier: "SMA-51",
        title: "[Execution] Tool Gateway health check",
      }), { status: 201, headers: { "content-type": "application/json" } }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        id: "issue-1",
        identifier: "SMA-49",
        status: "blocked",
      }), { status: 200, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);

    const stdout: string[] = [];
    let metaPrompt = "";
    const result = await execute({
      runId: "run-1",
      agent: {
        id: "agent-1",
        companyId: "company-1",
        name: "AI Architect",
        adapterType: "local_api_model",
        adapterConfig: {},
      },
      runtime: {
        sessionId: null,
        sessionParams: null,
        sessionDisplayId: null,
        taskKey: null,
      },
      config: {
        baseUrl: "http://127.0.0.1:28909/v1",
        model: "gemma-4-12B-it-Q4_K_M.gguf",
      },
      context: {
        issueId: "issue-1",
        paperclipWake: {
          reason: "issue_assigned",
          issue: { id: "issue-1", identifier: "SMA-49", title: "Validate handoff" },
        },
      },
      authToken: "run-jwt-token",
      onLog: async (stream, chunk) => {
        if (stream === "stdout") stdout.push(chunk);
      },
      onMeta: async (meta) => {
        metaPrompt = meta.prompt ?? "";
      },
    });

    expect(result.exitCode).toBe(0);
    expect(result.errorMessage).toBeUndefined();
    expect(result.resultJson).toMatchObject({
      actions: [
        expect.objectContaining({ type: "create_child_issue", issueId: "child-1" }),
        expect.objectContaining({ type: "update_current_issue", issueId: "issue-1", status: "blocked" }),
      ],
    });
    expect(stdout.join("")).toContain("Delegated to the integration execution agent.");
    expect(stdout.join("")).not.toContain("paperclip-actions");
    expect(metaPrompt).toContain("Paperclip action protocol:");

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls[1]?.[0]).toBe("http://127.0.0.1:3100/api/issues/issue-1/children");
    expect(fetchMock.mock.calls[2]?.[0]).toBe("http://127.0.0.1:3100/api/issues/issue-1");

    const createInit = fetchMock.mock.calls[1]?.[1] as RequestInit;
    const updateInit = fetchMock.mock.calls[2]?.[1] as RequestInit;
    expect(createInit.method).toBe("POST");
    expect(updateInit.method).toBe("PATCH");
    expect(createInit.headers).toMatchObject({ authorization: "Bearer run-jwt-token" });
    expect(updateInit.headers).toMatchObject({ authorization: "Bearer run-jwt-token" });
    expect(JSON.parse(String(createInit.body))).toMatchObject({
      title: "[Execution] Tool Gateway health check",
      assigneeAgentId: "43410f23-0f05-4b9b-9e90-dacd9ed276a8",
      status: "todo",
      blockParentUntilDone: true,
    });
    expect(JSON.parse(String(updateInit.body))).toMatchObject({
      status: "blocked",
      blockedByIssueIds: ["child-1"],
    });
  });

  it("returns an adapter error when a paperclip action cannot be applied", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({
        choices: [
          {
            message: {
              content: "Need a child issue.\n```paperclip-actions\n" + JSON.stringify({
                actions: [
                  {
                    type: "create_child_issue",
                    title: "Broken child issue",
                  },
                ],
              }) + "\n```",
            },
          },
        ],
      }), { status: 200, headers: { "content-type": "application/json" } }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: "forbidden" }), { status: 403, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await execute({
      runId: "run-2",
      agent: {
        id: "agent-2",
        companyId: "company-1",
        name: "CTO",
        adapterType: "local_api_model",
        adapterConfig: {},
      },
      runtime: {
        sessionId: null,
        sessionParams: null,
        sessionDisplayId: null,
        taskKey: null,
      },
      config: {
        baseUrl: "http://127.0.0.1:28909/v1",
      },
      context: {
        issueId: "issue-2",
      },
      authToken: "run-jwt-token",
      onLog: async () => {},
    });

    expect(result.exitCode).toBeNull();
    expect(result.errorCode).toBe("local_api_model_action_failed");
    expect(result.errorMessage).toContain("HTTP 403");
    expect(result.resultJson).toMatchObject({
      message: "Need a child issue.",
      actions: [expect.objectContaining({ type: "create_child_issue", title: "Broken child issue" })],
    });
  });
});
