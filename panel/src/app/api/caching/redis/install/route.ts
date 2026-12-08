import { NextResponse } from "next/server";
import { agentFetch } from "@/lib/agent";
import { handleRoute, requireAuth } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(): Promise<NextResponse> {
  return handleRoute(async () => {
    await requireAuth();
    const data = await agentFetch("/v1/caching/redis/install", { method: "POST" });
    return NextResponse.json(data);
  });
}
