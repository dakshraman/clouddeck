import { NextResponse } from "next/server";
import { resolveAgentTarget } from "@/lib/agent";
import { agentHeaders } from "@/lib/agent-headers";

const AGENT_TIMEOUT_MS = 15000;

/**
 * Forwards a request to the agent and passes its status and body through
 * unchanged. Shared by the v0.6 runtime, app, firewall and security routes.
 */
export async function proxyAgent(
  path: string,
  method: string,
  body?: unknown,
  timeoutMs: number = AGENT_TIMEOUT_MS,
): Promise<NextResponse> {
  const hasBody = body !== undefined;
  const target = await resolveAgentTarget(path);
  let res: Response;
  try {
    res = await fetch(target.url + path, {
      method,
      headers: agentHeaders(hasBody ? "application/json" : undefined, target.token),
      body: hasBody ? JSON.stringify(body) : undefined,
      cache: "no-store",
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    return NextResponse.json(
      { error: { message: "CloudDeck agent is unreachable" } },
      { status: 502 },
    );
  }

  const headers = new Headers();
  const contentType = res.headers.get("content-type");
  if (contentType) headers.set("Content-Type", contentType);
  if (res.status === 204 || res.status === 205 || res.status === 304) {
    return new NextResponse(null, { status: res.status, headers });
  }
  return new NextResponse(await res.text(), { status: res.status, headers });
}
