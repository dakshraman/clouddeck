import { NextResponse, type NextRequest } from "next/server";
import { proxyAgent } from "@/lib/agent-proxy";
import { HttpError, handleRoute, parseJsonBody, requireAuth } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Fetch whole-host memory budget and read-only server optimization audit. */
export async function GET(): Promise<NextResponse> {
  return handleRoute(async () => {
    await requireAuth();
    return proxyAgent("/v1/optimization", "GET");
  });
}

/** Preview or apply an explicitly selected optimization item. */
export async function POST(req: NextRequest): Promise<NextResponse> {
  return handleRoute(async () => {
    await requireAuth();
    const body = await parseJsonBody(req);
    const id = typeof body.id === "string" ? body.id.trim() : "";
    if (!id) {
      throw new HttpError(400, "optimization id is required", "invalid_id");
    }
    const previewOnly = body.previewOnly === true;
    return proxyAgent("/v1/optimization/apply", "POST", { id, previewOnly });
  });
}
