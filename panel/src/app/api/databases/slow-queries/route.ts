import { NextResponse, type NextRequest } from "next/server";
import { agentFetch } from "@/lib/agent";
import { handleRoute, requireAuth } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<NextResponse> {
  return handleRoute(async () => {
    await requireAuth();
    const qs = request.nextUrl.searchParams.toString();
    const path = qs ? `/v1/databases/slow-queries?${qs}` : "/v1/databases/slow-queries";
    const data = await agentFetch(path);
    return NextResponse.json(data);
  });
}
