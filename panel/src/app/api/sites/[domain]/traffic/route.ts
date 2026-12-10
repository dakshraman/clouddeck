import { NextResponse, type NextRequest } from "next/server";
import { proxyAgent } from "@/lib/agent-proxy";
import { DOMAIN_REGEX, HttpError, decodeDomainParam, handleRoute, requireAuth } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ domain: string }>;
}

async function resolveDomain(ctx: RouteContext): Promise<string> {
  const { domain: raw } = await ctx.params;
  const domain = decodeDomainParam(raw);
  if (!DOMAIN_REGEX.test(domain)) {
    throw new HttpError(400, "invalid domain name");
  }
  return domain;
}

/** Inspect live HTTP traffic, latency, and slow endpoints from Nginx logs. */
export async function GET(req: NextRequest, ctx: RouteContext): Promise<NextResponse> {
  return handleRoute(async () => {
    await requireAuth();
    const domain = await resolveDomain(ctx);

    const params = new URLSearchParams();
    for (const key of ["statusClass", "minLatencyMs", "q", "limit"]) {
      const val = req.nextUrl.searchParams.get(key);
      if (val) params.set(key, val);
    }
    const qs = params.toString();
    const path = `/v1/sites/${encodeURIComponent(domain)}/traffic${qs ? `?${qs}` : ""}`;
    return proxyAgent(path, "GET");
  });
}
