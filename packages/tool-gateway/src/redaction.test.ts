import { describe, expect, it } from "vitest";
import { redactDeep, redactText } from "./redaction.js";

describe("redaction", () => {
  it("redacts secret-looking object keys", () => {
    expect(
      redactDeep({
        authorization: "Bearer abc",
        nested: {
          apiKey: "secret",
          email: "user@example.com",
        },
      }),
    ).toEqual({
      authorization: "[REDACTED]",
      nested: {
        apiKey: "[REDACTED]",
        email: "user@example.com",
      },
    });
  });

  it("redacts bearer tokens in text", () => {
    expect(redactText("Authorization: Bearer abc123")).toBe("Authorization: Bearer [REDACTED]");
  });
});
