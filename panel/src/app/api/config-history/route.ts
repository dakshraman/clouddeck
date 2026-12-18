import { NextResponse, type NextRequest } from "next/server";
import { proxyAgent } from "@/lib/agent-proxy";
import { HttpError, handleRoute, parseJsonBody, requireAuth } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** List recent configuration revisions with redacted diffs. */
export async function GET(req: NextRequest): Promise<NextResponse> {
  return handleRoute(async () => {
    await requireAuth();
    const limit = req.nextUrl.searchParams.get("limit");
    const qs = limit ? `?limit=${encodeURIComponent(limit)}` : "";
    return proxyAgent(`/v1/config-history${qs}`, "GET");
  });
}

/** Preview or execute a rollback for a configuration revision. */
export async function POST(req: NextRequest): Promise<NextResponse> {
  return handleRoute(async () => {
    await requireAuth();
    const body = await parseJsonBody(req);
    const id = typeof body.id === "string" ? body.id.trim() : "";
    if (!id) {
      throw new HttpError(400, "revision id is required", "invalid_id");
    }
    const preview = body.preview === true;
    const qs = preview ? "?preview=true" : "";
    return proxyAgent(`/v1/config-history/${encodeURIComponent(id)}/rollback${qs}`, "POST", { preview });
  });
}
