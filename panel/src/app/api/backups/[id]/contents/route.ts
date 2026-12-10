import { NextResponse, type NextRequest } from "next/server";
import { agentFetch } from "@/lib/agent";
import { HttpError, handleRoute, json, requireAuth } from "@/lib/http";
import type { BackupArchiveContentsResponse } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const BACKUP_ID_REGEX = /^[a-z0-9][a-z0-9._-]{0,199}$/;

interface RouteContext {
  params: Promise<{ id: string }>;
}

async function resolveId(ctx: RouteContext): Promise<string> {
  const { id: raw } = await ctx.params;
  let id = raw;
  try {
    id = decodeURIComponent(raw);
  } catch {
    // Malformed escape sequence; the regex check below rejects it.
  }
  if (!BACKUP_ID_REGEX.test(id)) {
    throw new HttpError(400, "invalid backup id", "invalid_id");
  }
  return id;
}

export async function GET(_req: NextRequest, ctx: RouteContext): Promise<NextResponse> {
  return handleRoute(async () => {
    await requireAuth();
    const id = await resolveId(ctx);
    const data = await agentFetch<BackupArchiveContentsResponse>(
      `/v1/backups/${encodeURIComponent(id)}/contents`,
      { method: "GET" },
    );
    return json(data);
  });
}
