import { NextResponse, type NextRequest } from "next/server";
import { proxyAgent } from "@/lib/agent-proxy";
import { handleRoute, parseJsonBody, requireAuth } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface TailscaleActionBody {
  action?: "install" | "up" | "down" | "funnel";
  authKey?: string;
  hostname?: string;
  enableSSH?: boolean;
  port?: number;
  enable?: boolean;
}

/** Get Tailscale mesh VPN and Funnel status */
export async function GET(): Promise<NextResponse> {
  return handleRoute(async () => {
    await requireAuth();
    return proxyAgent("/v1/tunnel/tailscale/status", "GET");
  });
}

/** Control Tailscale lifecycle (install, up, down, funnel) */
export async function POST(req: NextRequest): Promise<NextResponse> {
  return handleRoute(async () => {
    await requireAuth();
    const body = (await parseJsonBody(req)) as TailscaleActionBody;
    const action = body?.action;

    switch (action) {
      case "install":
        return proxyAgent("/v1/tunnel/tailscale/install", "POST", {});
      case "up":
        return proxyAgent("/v1/tunnel/tailscale/up", "POST", {
          authKey: body.authKey ?? "",
          hostname: body.hostname ?? "",
          enableSSH: Boolean(body.enableSSH),
        });
      case "down":
        return proxyAgent("/v1/tunnel/tailscale/down", "POST", {});
      case "funnel":
        return proxyAgent("/v1/tunnel/tailscale/funnel", "POST", {
          port: body.port ?? 2083,
          enable: Boolean(body.enable),
        });
      default:
        return NextResponse.json(
          { error: { code: "invalid_action", message: "action must be one of: install, up, down, funnel" } },
          { status: 400 },
        );
    }
  });
}
