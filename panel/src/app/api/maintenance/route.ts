import { NextResponse, type NextRequest } from "next/server";
import { proxyAgent } from "@/lib/agent-proxy";
import { HttpError, handleRoute, parseJsonBody, requireAuth } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** List active (or all) maintenance windows. */
export async function GET(req: NextRequest): Promise<NextResponse> {
  return handleRoute(async () => {
    await requireAuth();
    const all = req.nextUrl.searchParams.get("all");
    const qs = all === "true" ? "?all=true" : "";
    return proxyAgent(`/v1/maintenance${qs}`, "GET");
  });
}

/** Start a scoped maintenance window. */
export async function POST(req: NextRequest): Promise<NextResponse> {
  return handleRoute(async () => {
    const user = await requireAuth();
    const body = await parseJsonBody(req);
    return proxyAgent("/v1/maintenance", "POST", {
      ...body,
      createdBy: typeof body.createdBy === "string" && body.createdBy.trim() ? body.createdBy : user.username,
    });
  });
}

/** Cancel an active maintenance window by id. */
export async function DELETE(req: NextRequest): Promise<NextResponse> {
  return handleRoute(async () => {
    await requireAuth();
    let id = req.nextUrl.searchParams.get("id")?.trim() ?? "";
    if (!id) {
      try {
        const body = await parseJsonBody(req);
        if (typeof body.id === "string") id = body.id.trim();
      } catch {
        // Ignore empty/non-JSON body when checking query param fallback.
      }
    }
    if (!id) {
      throw new HttpError(400, "maintenance window id is required", "invalid_id");
    }
    return proxyAgent(`/v1/maintenance?id=${encodeURIComponent(id)}`, "DELETE");
  });
}
