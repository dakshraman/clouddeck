import { NextResponse, type NextRequest } from "next/server";
import { agentFetch } from "@/lib/agent";
import {
  DOMAIN_REGEX,
  HttpError,
  decodeDomainParam,
  handleRoute,
  json,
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
    return json(await agentFetch(`/v1/sites/${encodeURIComponent(domain)}/limits`));
  });
}

export async function PUT(req: NextRequest, ctx: RouteContext): Promise<NextResponse> {
  return handleRoute(async () => {
    await requireAuth();
    const domain = await resolveDomain(ctx);
    const body = await parseJsonBody(req);
    const isPreview = req.nextUrl.searchParams.get("preview") === "true";
    const suffix = isPreview ? "?preview=true" : "";
    const data = await agentFetch(`/v1/sites/${encodeURIComponent(domain)}/limits${suffix}`, {
      method: "PUT",
      body,
    });
    return json(data);
  });
}

export async function DELETE(_req: NextRequest, ctx: RouteContext): Promise<NextResponse> {
  return handleRoute(async () => {
    await requireAuth();
    const domain = await resolveDomain(ctx);
    const data = await agentFetch(`/v1/sites/${encodeURIComponent(domain)}/limits`, {
      method: "DELETE",
    });
    return json(data);
  });
}
