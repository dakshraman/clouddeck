import { NextResponse, type NextRequest } from "next/server";
import { proxyAgent } from "@/lib/agent-proxy";
import { HttpError, handleRoute, requireAuth } from "@/lib/http";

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

    const path = req.nextUrl.searchParams.get("path") ?? "";
    if (!isValidServerPath(path)) {
      throw new HttpError(400, "invalid path", "invalid_path");
    }

    const query = new URLSearchParams({ path });
    return proxyAgent(`/v1/fs?${query}`, "GET");
  });
}

export async function DELETE(req: NextRequest): Promise<NextResponse> {
  return handleRoute(async () => {
    await requireAuth();

    const path = req.nextUrl.searchParams.get("path");
    if (!isValidServerPath(path)) {
      throw new HttpError(400, "invalid path", "invalid_path");
    }

    const query = new URLSearchParams({ path });
    if (req.nextUrl.searchParams.get("recursive") === "true") {
      query.set("recursive", "true");
    }
    return proxyAgent(`/v1/fs?${query}`, "DELETE");
  });
}
