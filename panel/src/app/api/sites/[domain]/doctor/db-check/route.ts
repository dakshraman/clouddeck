import { NextResponse, type NextRequest } from "next/server";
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

/** Tests or repairs the site's database connection using credentials in .env or wp-config.php. */
export async function POST(req: NextRequest, ctx: RouteContext): Promise<NextResponse> {
  return handleRoute(async () => {
    await requireAuth();
    const { domain: raw } = await ctx.params;
    const domain = decodeDomainParam(raw);
    if (!DOMAIN_REGEX.test(domain)) {
      throw new HttpError(400, "invalid domain name");
    }

    let action = "check";
    try {
      const body = await parseJsonBody(req);
      if (typeof body.action === "string" && body.action.trim() !== "") {
        action = body.action.trim();
      }
    } catch {
      // Empty body defaults to "check".
    }

    if (action !== "check" && action !== "repair") {
      throw new HttpError(400, 'action must be "check" or "repair"', "invalid_action");
    }

    const endpoint = action === "repair" ? "db-repair" : "db-check";
    return proxyAgent(`/v1/sites/${encodeURIComponent(domain)}/doctor/${endpoint}`, "POST", {});
  });
}
