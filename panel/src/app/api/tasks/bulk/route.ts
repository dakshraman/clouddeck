import { NextResponse, type NextRequest } from "next/server";
import { proxyAgent } from "@/lib/agent-proxy";
import { HttpError, handleRoute, parseJsonBody, requireAuth } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ALLOWED_BULK_ACTIONS = new Set([
  "ssl_renew",
  "cache_purge",
  "backup",
  "git_deploy",
]);

/** List bulk jobs or stream bounded, redacted task logs with resume offsets. */
export async function GET(req: NextRequest): Promise<NextResponse> {
  return handleRoute(async () => {
    await requireAuth();
    const logsFor = req.nextUrl.searchParams.get("logsFor")?.trim();
    if (logsFor) {
      const rawOffset = req.nextUrl.searchParams.get("offset") ?? "0";
      const offset = Number.parseInt(rawOffset, 10);
      if (!Number.isFinite(offset) || offset < 0) {
        throw new HttpError(400, "offset must be a non-negative integer", "invalid_offset");
      }
      return proxyAgent(
        `/v1/tasks/${encodeURIComponent(logsFor)}/logs?offset=${offset}`,
        "GET",
      );
    }
    return proxyAgent("/v1/tasks/bulk", "GET");
  });
}

/** Start a bulk site action or retry only failed items of an existing bulk job. */
export async function POST(req: NextRequest): Promise<NextResponse> {
  return handleRoute(async () => {
    const user = await requireAuth();
    const body = await parseJsonBody(req);

    if (body.action === "retry" || typeof body.retryJobId === "string") {
      const jobId =
        typeof body.retryJobId === "string"
          ? body.retryJobId.trim()
          : typeof body.jobId === "string"
            ? body.jobId.trim()
            : "";
      if (!jobId) {
        throw new HttpError(400, "jobId is required to retry failed items", "invalid_id");
      }
      return proxyAgent(`/v1/tasks/bulk/${encodeURIComponent(jobId)}/retry`, "POST", {});
    }

    const action = typeof body.action === "string" ? body.action.trim() : "";
    if (!ALLOWED_BULK_ACTIONS.has(action)) {
      throw new HttpError(400, `unsupported bulk action: ${action || "empty"}`, "invalid_action");
    }

    if (!Array.isArray(body.domains)) {
      throw new HttpError(400, "domains must be a non-empty array", "invalid_domains");
    }
    const domains = body.domains
      .filter((d): d is string => typeof d === "string")
      .map((d) => d.trim().toLowerCase())
      .filter(Boolean);

    if (domains.length === 0) {
      throw new HttpError(400, "at least one target domain is required", "invalid_domains");
    }

    const rawConcurrency = typeof body.concurrency === "number" ? body.concurrency : 4;
    const concurrency = Math.max(1, Math.min(16, Math.trunc(rawConcurrency)));

    const payload: Record<string, unknown> = {
      action,
      domains,
      concurrency,
      requestedBy: user.username,
    };
    if (Array.isArray(body.allowedDomains)) {
      payload.allowedDomains = body.allowedDomains.filter((d): d is string => typeof d === "string");
    }

    return proxyAgent("/v1/tasks/bulk", "POST", payload);
  });
}
