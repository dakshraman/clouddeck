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

export async function POST(req: NextRequest): Promise<NextResponse> {
  return handleRoute(async () => {
    await requireAuth();

    const body = await parseJsonBody(req);
    const { from, to, overwrite } = body;
    if (!isValidServerPath(from)) {
      throw new HttpError(400, "invalid path", "invalid_path");
    }
    if (!isValidServerPath(to) || to === "") {
      throw new HttpError(400, "invalid destination path", "invalid_path");
    }
    if (overwrite !== undefined && typeof overwrite !== "boolean") {
      throw new HttpError(400, "invalid overwrite flag", "invalid_path");
    }

    const payload: { from: string; to: string; overwrite?: boolean } = { from, to };
    if (overwrite === true) payload.overwrite = true;

    return proxyAgent("/v1/fs/copy", "POST", payload);
  });
}
