import { describe, expect, it } from "vitest";
import { isTrustedInternalFetchHostname } from "../services/plugin-host-services.js";

describe("plugin host services fetch allowlist", () => {
  it("allows the trusted internal tool gateway hostname", () => {
    expect(isTrustedInternalFetchHostname("paperclip-tool-gateway")).toBe(true);
    expect(isTrustedInternalFetchHostname("PAPERCLIP-TOOL-GATEWAY")).toBe(true);
  });

  it("does not trust public hostnames", () => {
    expect(isTrustedInternalFetchHostname("example.com")).toBe(false);
  });
});
