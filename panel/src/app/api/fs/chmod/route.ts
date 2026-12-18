import { NextResponse, type NextRequest } from "next/server";
import { proxyAgent } from "@/lib/agent-proxy";
import { HttpError, handleRoute, parseJsonBody, requireAuth } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Octal mode, three or four digits: "644" or "0755" (docs/api.md section 1.9). */
const MODE_REGEX = /^0?[0-7]{3}$/;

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
    const { path, mode: rawMode, recursive } = body;
    if (!isValidServerPath(path)) {
      throw new HttpError(400, "invalid path", "invalid_path");
    }

    const mode =
      typeof rawMode === "string"
        ? rawMode.trim()
        : typeof rawMode === "number"
          ? String(rawMode)
          : "";
    if (!MODE_REGEX.test(mode)) {
      throw new HttpError(
        400,
        'invalid mode — use an octal mode like "644" or "0755"',
        "invalid_mode",
      );
    }

    if (recursive !== undefined && typeof recursive !== "boolean") {
      throw new HttpError(400, "invalid recursive flag", "invalid_mode");
    }

    const payload: { path: string; mode: string; recursive?: boolean } = { path, mode };
    if (recursive === true) payload.recursive = true;

    return proxyAgent("/v1/fs/chmod", "POST", payload);
  });
}
