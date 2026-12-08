import { NextResponse, type NextRequest } from "next/server";
import { handleRoute, requireAuth } from "@/lib/http";
import { proxyLocalHttp } from "@/lib/local-proxy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function handle(
  request: NextRequest,
  context: { params: Promise<{ path?: string[] }> },
): Promise<NextResponse> {
  return handleRoute(async () => {
    await requireAuth();
    const { path = [] } = await context.params;
    const targetPath = path.length > 0 ? `/${path.join("/")}` : "/";
    return proxyLocalHttp(request, {
      targetOrigin: "http://127.0.0.1:8889",
      targetPath,
      proxyBase: "/api/postgres/viewer/proxy",
    });
  });
}

export const GET = handle;
export const POST = handle;
export const PUT = handle;
export const PATCH = handle;
export const DELETE = handle;
export const HEAD = handle;
