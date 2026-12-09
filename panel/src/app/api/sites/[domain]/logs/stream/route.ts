import { NextResponse, type NextRequest } from "next/server";
import { resolveAgentTarget } from "@/lib/agent";
import { agentHeaders } from "@/lib/agent-headers";
import {
  DOMAIN_REGEX,
  HttpError,
  decodeDomainParam,
  handleRoute,
  requireAuth,
} from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const LOG_SOURCES = ["nginx-error", "nginx-access", "php-fpm", "app"] as const;

interface RouteContext {
  params: Promise<{ domain: string }>;
}

/** Streams live SSE log events from the agent for the specified site and source. */
export async function GET(req: NextRequest, ctx: RouteContext): Promise<Response> {
  let domain: string;
  let source: string;

  try {
    await requireAuth();
    const { domain: raw } = await ctx.params;
    domain = decodeDomainParam(raw);
    if (!DOMAIN_REGEX.test(domain)) {
      throw new HttpError(400, "invalid domain name");
    }

    source = req.nextUrl.searchParams.get("source") ?? "nginx-error";
    if (!(LOG_SOURCES as readonly string[]).includes(source)) {
      throw new HttpError(
        400,
        "source must be one of nginx-error, nginx-access, php-fpm, app",
        "invalid_source",
      );
    }
  } catch (err) {
    return handleRoute(async () => {
      throw err;
    });
  }

  const agentPath = `/v1/sites/${encodeURIComponent(domain)}/logs/stream?source=${encodeURIComponent(source)}`;
  const target = await resolveAgentTarget(agentPath);

  let agentRes: Response;
  try {
    agentRes = await fetch(target.url + agentPath, {
      method: "GET",
      headers: agentHeaders(undefined, target.token),
      cache: "no-store",
      signal: req.signal,
    });
  } catch {
    return NextResponse.json(
      { error: { message: "CloudDeck agent is unreachable" } },
      { status: 502 },
    );
  }

  if (!agentRes.ok || !agentRes.body) {
    const text = await agentRes.text().catch(() => "");
    return new NextResponse(text || JSON.stringify({ error: { message: "Failed to stream logs" } }), {
      status: agentRes.status || 502,
      headers: { "Content-Type": agentRes.headers.get("content-type") ?? "application/json" },
    });
  }

  return new Response(agentRes.body, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
