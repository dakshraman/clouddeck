import { NextResponse, type NextRequest } from "next/server";
import { proxyAgent } from "@/lib/agent-proxy";
import { HttpError, handleRoute, parseJsonBody, requireAuth } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_PATHS = 256;
const ARCHIVE_TIMEOUT_MS = 120_000;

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
    const { paths, format, target } = body;
    if (!Array.isArray(paths) || paths.length === 0 || paths.length > MAX_PATHS) {
      throw new HttpError(400, "invalid paths — at least one path is required", "invalid_path");
    }
    const resolvedPaths = paths.map((entry) => {
      if (!isValidServerPath(entry)) {
        throw new HttpError(400, "invalid path", "invalid_path");
      }
      return entry;
    });
    if (format !== "tar.gz" && format !== "zip") {
      throw new HttpError(400, 'invalid format — use "tar.gz" or "zip"', "invalid_format");
    }
    if (!isValidServerPath(target) || target === "") {
      throw new HttpError(400, "invalid target path", "invalid_path");
    }

    return proxyAgent(
      "/v1/fs/compress",
      "POST",
      { paths: resolvedPaths, format, target },
      ARCHIVE_TIMEOUT_MS,
    );
  });
}
