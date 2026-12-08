import { NextResponse, type NextRequest } from "next/server";
import { agentFetch } from "@/lib/agent";
import { handleRoute, requireAuth } from "@/lib/http";
import { proxyLocalHttp } from "@/lib/local-proxy";
import type { PmaStatusResponse } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function handle(
  request: NextRequest,
  context: { params: Promise<{ path?: string[] }> },
): Promise<NextResponse> {
  return handleRoute(async () => {
    await requireAuth();
    const status = await agentFetch<PmaStatusResponse>("/v1/phpmyadmin/status");
    if (!status.installed || typeof status.port !== "number" || !status.urlPath) {
      return NextResponse.json(
        { error: { code: "pma_unavailable", message: "phpMyAdmin is not installed or not running" } },
        { status: 503 },
      );
    }
    const { path = [] } = await context.params;
    const rawPath = path.length > 0 ? `/${path.join("/")}` : status.urlPath;
    const targetPath =
      request.nextUrl.pathname.endsWith("/") && !rawPath.endsWith("/") ? `${rawPath}/` : rawPath;
    return proxyLocalHttp(request, {
      targetOrigin: `http://127.0.0.1:${status.port}`,
      targetPath,
      proxyBase: "/api/phpmyadmin/proxy",
      rewritePrefix: status.urlPath,
    });
  });
}

export const GET = handle;
export const POST = handle;
export const PUT = handle;
export const PATCH = handle;
export const DELETE = handle;
export const HEAD = handle;
