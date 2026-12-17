import { NextResponse, type NextRequest } from "next/server";
import { proxyAgent } from "@/lib/agent-proxy";
import { HttpError, handleRoute, parseJsonBody, requireAuth } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Get Remote Panel Access Quick Tunnel status */
export async function GET(): Promise<NextResponse> {
  return handleRoute(async () => {
    await requireAuth();
    return proxyAgent("/v1/tunnel/panel", "GET");
  });
}

/** Start or stop the Remote Panel Access Quick Tunnel */
export async function POST(req: NextRequest): Promise<NextResponse> {
  return handleRoute(async () => {
    await requireAuth();
    const body = await parseJsonBody(req);
    const action = body.action;
    if (action === "start") {
      const port = typeof body.port === "number" && body.port > 0 ? body.port : 2083;
      return proxyAgent("/v1/tunnel/panel/start", "POST", { port });
    }
    if (action === "stop") {
      return proxyAgent("/v1/tunnel/panel/stop", "POST", {});
    }
    throw new HttpError(400, "invalid action; expected 'start' or 'stop'", "invalid_action");
  });
}
