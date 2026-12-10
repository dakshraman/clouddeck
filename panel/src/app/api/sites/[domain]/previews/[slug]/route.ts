import { type NextRequest, type NextResponse } from "next/server";
import { proxyAgent } from "@/lib/agent-proxy";
import {
  DOMAIN_REGEX,
  HttpError,
  decodeDomainParam,
  handleRoute,
  requireAuth,
} from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SLUG_REGEX = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;

interface RouteContext {
  params: Promise<{ domain: string; slug: string }>;
}

export async function DELETE(_req: NextRequest, ctx: RouteContext): Promise<NextResponse> {
  return handleRoute(async () => {
    await requireAuth();
    const { domain: rawDomain, slug: rawSlug } = await ctx.params;

    const domain = decodeDomainParam(rawDomain);
    if (!DOMAIN_REGEX.test(domain)) {
      throw new HttpError(400, "invalid domain name");
    }

    let decodedSlug = rawSlug;
    try {
      decodedSlug = decodeURIComponent(rawSlug);
    } catch {
      // Malformed escape sequence; regex below rejects it.
    }
    const slug = decodedSlug.trim().toLowerCase();
    if (!SLUG_REGEX.test(slug)) {
      throw new HttpError(400, "invalid preview slug", "invalid_slug");
    }

    return proxyAgent(
      `/v1/sites/${encodeURIComponent(domain)}/previews/${encodeURIComponent(slug)}`,
      "DELETE",
    );
  });
}
