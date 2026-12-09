import { NextResponse, type NextRequest } from "next/server";
import { agentFetch } from "@/lib/agent";
import { handleRoute, requireAuth } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest): Promise<NextResponse> {
  return handleRoute(async () => {
    await requireAuth();
    const body = (await request.json()) as Record<string, unknown>;
    const data = await agentFetch("/v1/databases/studio/row", {
      method: "POST",
      body,
    });
    return NextResponse.json(data);
  });
}

export async function PUT(request: NextRequest): Promise<NextResponse> {
  return handleRoute(async () => {
    await requireAuth();
    const body = (await request.json()) as Record<string, unknown>;
    const data = await agentFetch("/v1/databases/studio/row", {
      method: "PUT",
      body,
    });
    return NextResponse.json(data);
  });
}

export async function DELETE(request: NextRequest): Promise<NextResponse> {
  return handleRoute(async () => {
    await requireAuth();
    const body = (await request.json()) as Record<string, unknown>;
    const data = await agentFetch("/v1/databases/studio/row", {
      method: "DELETE",
      body,
    });
    return NextResponse.json(data);
  });
}
