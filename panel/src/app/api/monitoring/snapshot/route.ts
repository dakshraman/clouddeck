import { NextResponse, type NextRequest } from "next/server";
import { proxyAgent } from "@/lib/agent-proxy";
import { HttpError, handleRoute, requireAuth } from "@/lib/http";
import type { MonitoringTimeRange } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const VALID_RANGES = new Set<MonitoringTimeRange>(["1h", "6h", "24h", "7d", "30d"]);

/** Fetch current monitoring telemetry snapshot and historical series for a time range. */
export async function GET(req: NextRequest): Promise<NextResponse> {
  return handleRoute(async () => {
    await requireAuth();
    const rawRange = req.nextUrl.searchParams.get("range") ?? "1h";
    if (!VALID_RANGES.has(rawRange as MonitoringTimeRange)) {
      throw new HttpError(400, "invalid range; expected 1h, 6h, 24h, 7d, or 30d", "invalid_range");
    }
    const params = new URLSearchParams({ range: rawRange });
    const cursor = req.nextUrl.searchParams.get("cursor")?.trim();
    if (cursor) {
      params.set("cursor", cursor);
    }
    return proxyAgent(`/v1/monitoring/snapshot?${params.toString()}`, "GET");
  });
}
