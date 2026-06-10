import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_BASE_URL, normalizeBaseUrl } from "./base-url.js";

afterEach(() => {
  delete process.env.PAPERCLIP_LOCAL_API_HOST_GATEWAY;
});

describe("normalizeBaseUrl", () => {
  it("returns the default URL when config is empty", () => {
    expect(normalizeBaseUrl(undefined)).toBe(DEFAULT_BASE_URL);
  });

  it("keeps localhost URLs unchanged when no gateway override is set", () => {
    expect(normalizeBaseUrl("http://127.0.0.1:28909/v1/")).toBe(DEFAULT_BASE_URL);
  });

  it("rewrites localhost URLs to the configured gateway host", () => {
    process.env.PAPERCLIP_LOCAL_API_HOST_GATEWAY = "host.docker.internal";
    expect(normalizeBaseUrl("http://127.0.0.1:28909/v1")).toBe("http://host.docker.internal:28909/v1");
    expect(normalizeBaseUrl("http://localhost:28909/v1/")).toBe("http://host.docker.internal:28909/v1");
  });

  it("leaves non-local hosts unchanged", () => {
    process.env.PAPERCLIP_LOCAL_API_HOST_GATEWAY = "host.docker.internal";
    expect(normalizeBaseUrl("http://192.168.1.2:28909/v1")).toBe("http://192.168.1.2:28909/v1");
  });
});
