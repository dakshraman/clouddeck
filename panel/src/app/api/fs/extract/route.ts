import { NextResponse, type NextRequest } from "next/server";
import { proxyAgent } from "@/lib/agent-proxy";
import { HttpError, handleRoute, parseJsonBody, requireAuth } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** docs/api.md section 1.9: only .tar.gz, .tgz and .zip archives are supported. */
const ARCHIVE_REGEX = /\.(tar\.gz|tgz|zip)$/i;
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
    const { archive, dest } = body;
    if (!isValidServerPath(archive)) {
      throw new HttpError(400, "invalid path", "invalid_path");
    }
    if (!ARCHIVE_REGEX.test(archive)) {
      throw new HttpError(
        400,
        "invalid archive — .tar.gz, .tgz or .zip is required",
        "invalid_archive",
      );
    }
    if (!isValidServerPath(dest)) {
      throw new HttpError(400, "invalid destination path", "invalid_path");
    }

    return proxyAgent("/v1/fs/extract", "POST", { archive, dest }, ARCHIVE_TIMEOUT_MS);
  });
}
