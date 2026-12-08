import { NextResponse, type NextRequest } from "next/server";
import { agentFetch } from "@/lib/agent";
import { handleRoute, requireAuth } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest): Promise<NextResponse> {
  return handleRoute(async () => {
    await requireAuth();
    const body = (await request.json()) as { engine?: string; db?: string; sql?: string };
    const data = await agentFetch("/v1/databases/studio/query", {
      method: "POST",
      body: JSON.stringify(body),
    });
    return NextResponse.json(data);
  });
}
