import { cookies } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";
import { ACTIVE_NODE_COOKIE_NAME, agentFetch } from "@/lib/agent";
import { config } from "@/lib/config";
import { handleRoute, HttpError, json, parseJsonBody, requireAuth } from "@/lib/http";
import type { FleetNode } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ACTIVE_NODE_TTL_SECONDS = 60 * 60 * 24 * 30;

/** Return the currently selected fleet node ID from the HttpOnly cookie. */
export async function GET(): Promise<NextResponse> {
  return handleRoute(async () => {
    await requireAuth();
    const cookieStore = await cookies();
    const raw = cookieStore.get(ACTIVE_NODE_COOKIE_NAME)?.value?.trim();
    return json({ nodeId: raw || null });
  });
}

/** Switch the active fleet node (or pass null to reset to the local primary controller). */
export async function POST(req: NextRequest): Promise<NextResponse> {
  return handleRoute(async () => {
    await requireAuth();
    const body = await parseJsonBody(req);

    if (body.nodeId !== null && typeof body.nodeId !== "string") {
      throw new HttpError(400, "nodeId must be a string or null");
    }

    const nodeId = typeof body.nodeId === "string" ? body.nodeId.trim() || null : null;

    if (nodeId !== null) {
      const data = await agentFetch<{ nodes?: FleetNode[] }>("/v1/fleet/nodes");
      const exists = (data.nodes ?? []).some((node) => node.id === nodeId);
      if (!exists) {
        throw new HttpError(404, "Fleet node not found", "node_not_found");
      }
    }

    const cookieStore = await cookies();
    cookieStore.set(ACTIVE_NODE_COOKIE_NAME, nodeId ?? "", {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      secure: config.cookieSecure,
      maxAge: nodeId ? ACTIVE_NODE_TTL_SECONDS : 0,
    });

    return json({ nodeId });
  });
}
