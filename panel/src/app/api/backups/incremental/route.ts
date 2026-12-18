import { NextResponse, type NextRequest } from "next/server";
import { agentFetch } from "@/lib/agent";
import { HttpError, handleRoute, json, parseJsonBody, requireAuth } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(): Promise<NextResponse> {
  return handleRoute(async () => {
    await requireAuth();
    return json(await agentFetch<{ chains: unknown[] }>("/v1/backups/incremental"));
  });
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  return handleRoute(async () => {
    await requireAuth();
    const body = await parseJsonBody(req);
    const action = typeof body.action === "string" ? body.action : "create";

    if (action === "restore") {
      const backupId = typeof body.backupId === "string" ? body.backupId.trim() : "";
      const targetDir = typeof body.targetDir === "string" ? body.targetDir.trim() : "";
      const site = typeof body.site === "string" ? body.site.trim() : "";
      const dryRun = body.dryRun === true;
      if (!backupId || (!targetDir && !site)) {
        throw new HttpError(400, "backupId and targetDir (or site) are required", "invalid_request");
      }
      const res = await agentFetch<unknown>("/v1/backups/incremental/restore", {
        method: "POST",
        body: { backupId, targetDir, site, dryRun },
      });
      return json(res);
    }

    if (action === "verify") {
      const chainId = typeof body.chainId === "string" ? body.chainId.trim() : "";
      if (!chainId) {
        throw new HttpError(400, "chainId is required", "invalid_request");
      }
      const res = await agentFetch<unknown>("/v1/backups/incremental/verify", {
        method: "POST",
        body: { chainId },
      });
      return json(res);
    }

    if (action === "prune") {
      const chainId = typeof body.chainId === "string" ? body.chainId.trim() : "";
      const keepLast = typeof body.keepLast === "number" ? body.keepLast : Number(body.keepLast);
      if (!chainId || !Number.isFinite(keepLast) || keepLast < 1) {
        throw new HttpError(400, "chainId and keepLast >= 1 are required", "invalid_request");
      }
      const res = await agentFetch<unknown>("/v1/backups/incremental/prune", {
        method: "POST",
        body: { chainId, keepLast: Math.floor(keepLast) },
      });
      return json(res);
    }

    const sourceDir = typeof body.sourceDir === "string" ? body.sourceDir.trim() : "";
    const targetName = typeof body.targetName === "string" ? body.targetName.trim() : "";
    const site = typeof body.site === "string" ? body.site.trim() : "";
    if (!site && (!sourceDir || !targetName)) {
      throw new HttpError(400, "sourceDir and targetName (or site) are required", "invalid_request");
    }

    const res = await agentFetch<unknown>("/v1/backups/incremental", {
      method: "POST",
      body: { sourceDir, targetName, site },
    });
    return json(res, 201);
  });
}
