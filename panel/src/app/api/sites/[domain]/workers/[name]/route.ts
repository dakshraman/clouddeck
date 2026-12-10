import { NextResponse, type NextRequest } from "next/server";
import { agentFetch } from "@/lib/agent";
import {
  DOMAIN_REGEX,
  HttpError,
  decodeDomainParam,
  handleRoute,
  json,
  requireAuth,
} from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ domain: string; name: string }>;
}

export async function DELETE(_req: NextRequest, ctx: RouteContext): Promise<NextResponse> {
  return handleRoute(async () => {
    await requireAuth();
    const { domain: rawDomain, name: rawName } = await ctx.params;
    const domain = decodeDomainParam(rawDomain);
    if (!DOMAIN_REGEX.test(domain)) {
      throw new HttpError(400, "invalid domain name");
    }
    const name = decodeURIComponent(rawName).trim();
    if (!name) {
      throw new HttpError(400, "invalid worker name");
    }
    return json(
      await agentFetch(
        `/v1/sites/${encodeURIComponent(domain)}/workers/${encodeURIComponent(name)}`,
        { method: "DELETE" },
      ),
    );
  });
}
