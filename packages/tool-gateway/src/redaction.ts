const SECRET_KEY_PATTERN = /(?:authorization|cookie|token|password|passwd|secret|api[-_]?key|private[-_]?key|credential)/i;
const BEARER_PATTERN = /\bBearer\s+[-._~+/A-Za-z0-9]+=*/g;

export function redactText(value: string): string {
  return value.replace(BEARER_PATTERN, "Bearer [REDACTED]");
}

export function redactDeep(value: unknown): unknown {
  if (value == null) return value;
  if (typeof value === "string") return redactText(value);
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (Array.isArray(value)) return value.map((entry) => redactDeep(entry));
  if (typeof value !== "object") return "[REDACTED]";

  const result: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    result[key] = SECRET_KEY_PATTERN.test(key) ? "[REDACTED]" : redactDeep(entry);
  }
  return result;
}
