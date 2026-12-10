import { type NextRequest, type NextResponse } from "next/server";
import { proxyAgent } from "@/lib/agent-proxy";
import {
  DOMAIN_REGEX,
  HttpError,
  decodeDomainParam,
  handleRoute,
  parseJsonBody,
  requireAuth,
} from "@/lib/http";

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

export async function GET(_req: NextRequest, ctx: RouteContext): Promise<NextResponse> {
  return handleRoute(async () => {
    await requireAuth();
    const domain = await resolveDomain(ctx);
    return proxyAgent(`/v1/sites/${encodeURIComponent(domain)}/previews`, "GET");
  });
}

export async function POST(req: NextRequest, ctx: RouteContext): Promise<NextResponse> {
  return handleRoute(async () => {
    await requireAuth();
    const domain = await resolveDomain(ctx);

    const body = await parseJsonBody(req);
    const branch = typeof body.branch === "string" ? body.branch.trim() : "";
    if (!branch) {
      throw new HttpError(400, "branch name is required", "missing_branch");
    }
    const previewDomain =
      typeof body.previewDomain === "string" ? body.previewDomain.trim().toLowerCase() : "";

    return proxyAgent(
      `/v1/sites/${encodeURIComponent(domain)}/previews`,
      "POST",
      { branch, previewDomain },
      30000,
    );
  });
}
