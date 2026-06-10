import { randomUUID } from "node:crypto";
import { redactDeep } from "./redaction.js";
import type { AuditRecord, AuditStore, AuditStoreRecordInput } from "./types.js";

export function createMemoryAuditStore(): AuditStore {
  const records: AuditRecord[] = [];

  return {
    record(input: AuditStoreRecordInput) {
      const record: AuditRecord = {
        id: `audit_${randomUUID()}`,
        timestamp: new Date().toISOString(),
        tool: input.tool,
        meta: redactDeep(input.meta ?? {}),
        target: input.target ?? null,
        requestSummary: input.requestSummary ?? null,
        approvalId: input.approvalId ?? null,
        status: input.status,
        errorCode: input.errorCode ?? null,
        resultSummary: input.resultSummary ?? null,
        data: redactDeep(input.data ?? {}),
      };
      records.push(record);
      return record;
    },
    listByRunId(runId: string) {
      return records.filter((record) => {
        const meta = record.meta;
        return Boolean(meta && typeof meta === "object" && "runId" in meta && meta.runId === runId);
      });
    },
    listAll() {
      return [...records];
    },
  };
}
