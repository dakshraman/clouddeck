import { NextResponse, type NextRequest } from "next/server";
import { proxyAgent } from "@/lib/agent-proxy";
import { HttpError, handleRoute, parseJsonBody, requireAuth } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function isValidServerPath(path: unknown): path is string {
  if (typeof path !== "string" || path.length > 4096) return false;
  if (path.includes("\\") || path.includes("\0")) return false;
  if (path === "" || path === "/") return true;
  const trimmed = path.startsWith("/") ? path.slice(1) : path;
  return trimmed.split("/").every((segment) => segment !== "" && segment !== "." && segment !== "..");
}

export async function GET(req: NextRequest): Promise<NextResponse> {
  return handleRoute(async () => {
    await requireAuth();

    const path = req.nextUrl.searchParams.get("path");
    if (!isValidServerPath(path)) {
      throw new HttpError(400, "invalid path", "invalid_path");
    }

    const query = new URLSearchParams({ path });
    return proxyAgent(`/v1/fs/content?${query}`, "GET");
  });
}

export async function PUT(req: NextRequest): Promise<NextResponse> {
  return handleRoute(async () => {
    await requireAuth();

    const body = await parseJsonBody(req);
    const { path, content } = body;
    if (!isValidServerPath(path)) {
      throw new HttpError(400, "invalid path", "invalid_path");
    }
    if (typeof content !== "string") {
      throw new HttpError(400, "invalid request body");
    }

    return proxyAgent("/v1/fs/content", "PUT", { path, content });
  });
}
