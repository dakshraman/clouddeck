import { NextResponse, type NextRequest } from "next/server";
import { proxyAgent } from "@/lib/agent-proxy";
import { handleRoute, requireAuth } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** List recent audit log records with optional limit, action, and query filters. */
export async function GET(req: NextRequest): Promise<NextResponse> {
  return handleRoute(async () => {
    await requireAuth();
    const params = new URLSearchParams();
    const limit = req.nextUrl.searchParams.get("limit");
    const action = req.nextUrl.searchParams.get("action");
    const q = req.nextUrl.searchParams.get("q");
    if (limit) params.set("limit", limit);
    if (action) params.set("action", action);
    if (q) params.set("q", q);
    const qs = params.toString();
    return proxyAgent(qs ? `/v1/audit?${qs}` : "/v1/audit", "GET");
  });
}
