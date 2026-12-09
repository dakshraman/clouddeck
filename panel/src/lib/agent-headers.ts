import { config } from "@/lib/config";

export function agentHeaders(contentType?: string, tokenOverride?: string): Headers {
  const headers = new Headers();
  if (contentType) headers.set("Content-Type", contentType);
  const token = tokenOverride !== undefined ? tokenOverride : config.agentToken;
  if (token) headers.set("X-CloudDeck-Agent-Token", token);
  return headers;
}
