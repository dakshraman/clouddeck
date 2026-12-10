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
  params: Promise<{ domain: string; name: string; action: string }>;
}

const ALLOWED_ACTIONS = new Set(["start", "stop", "restart"]);

export async function POST(_req: NextRequest, ctx: RouteContext): Promise<NextResponse> {
  return handleRoute(async () => {
    await requireAuth();
    const { domain: rawDomain, name: rawName, action: rawAction } = await ctx.params;
    const domain = decodeDomainParam(rawDomain);
    if (!DOMAIN_REGEX.test(domain)) {
      throw new HttpError(400, "invalid domain name");
    }
    const name = decodeURIComponent(rawName).trim();
    const action = decodeURIComponent(rawAction).trim().toLowerCase();
    if (!name) {
      throw new HttpError(400, "invalid worker name");
    }
    if (!ALLOWED_ACTIONS.has(action)) {
      throw new HttpError(400, "unsupported worker action");
    }
    return json(
      await agentFetch(
        `/v1/sites/${encodeURIComponent(domain)}/workers/${encodeURIComponent(name)}/${encodeURIComponent(action)}`,
        { method: "POST" },
      ),
    );
  });
}
