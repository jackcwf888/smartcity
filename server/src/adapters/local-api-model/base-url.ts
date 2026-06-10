import { asString } from "../utils.js";

export const DEFAULT_BASE_URL = "http://127.0.0.1:28909/v1";

export function normalizeBaseUrl(raw: unknown): string {
  const value = asString(raw, DEFAULT_BASE_URL).trim() || DEFAULT_BASE_URL;
  const trimmed = value.replace(/\/+$|\/+$/g, "");
  const gatewayHost = process.env.PAPERCLIP_LOCAL_API_HOST_GATEWAY?.trim();
  if (!gatewayHost) return trimmed;

  try {
    const url = new URL(trimmed);
    if (url.hostname === "127.0.0.1" || url.hostname === "localhost") {
      url.hostname = gatewayHost;
      return url.toString().replace(/\/+$|\/+$/g, "");
    }
  } catch {
    return trimmed;
  }

  return trimmed;
}
