import { describe, expect, it } from "vitest";
import { createMemoryAuditStore } from "./audit-store.js";

describe("memory audit store", () => {
  it("stores audit records by run id", () => {
    const store = createMemoryAuditStore();
    const first = store.record({
      tool: "http.request",
      meta: { runId: "run-1", issueId: "issue-1" },
      target: "https://example.com/register",
      requestSummary: "POST https://example.com/register",
      status: "ok",
      resultSummary: "Created user",
    });

    store.record({ tool: "approval.preview", meta: { runId: "run-2" }, status: "ok" });

    expect(first.id).toMatch(/^audit_/);
    expect(store.listByRunId("run-1")).toHaveLength(1);
    expect(store.listByRunId("run-2")).toHaveLength(1);
  });
});
