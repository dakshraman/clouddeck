import { NextResponse, type NextRequest } from "next/server";
import { resolveAgentTarget } from "@/lib/agent";
import { agentHeaders } from "@/lib/agent-headers";
import { HttpError, handleRoute, requireAuth } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const AGENT_TIMEOUT_MS = 120_000;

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

    const { searchParams } = req.nextUrl;
    const path = searchParams.get("path") ?? "";
    if (!isValidServerPath(path)) {
      throw new HttpError(400, "invalid path", "invalid_path");
    }

    let form: FormData;
    try {
      form = await req.formData();
    } catch {
      throw new HttpError(400, "invalid multipart body");
    }

    const outgoing = new FormData();
    let fileCount = 0;
    for (const value of form.getAll("file")) {
      if (value instanceof File) {
        outgoing.append("file", value, value.name);
        fileCount += 1;
      }
    }
    if (fileCount === 0) {
      throw new HttpError(400, "no files provided");
    }

    const query = new URLSearchParams({ path });
    const overwrite = searchParams.get("overwrite");
    if (overwrite !== null && overwrite !== "") {
      query.set("overwrite", overwrite);
    }

    const agentPath = `/v1/fs/upload?${query}`;
    const target = await resolveAgentTarget(agentPath);

    let res: Response;
    try {
      res = await fetch(target.url + agentPath, {
        method: "POST",
        headers: agentHeaders(undefined, target.token),
        body: outgoing,
        cache: "no-store",
        signal: AbortSignal.timeout(AGENT_TIMEOUT_MS),
      });
    } catch {
      return NextResponse.json(
        { error: { message: "CloudDeck agent is unreachable" } },
        { status: 502 },
      );
    }

    const headers = new Headers();
    const contentType = res.headers.get("content-type");
    if (contentType) headers.set("Content-Type", contentType);
    return new NextResponse(await res.text(), { status: res.status, headers });
  });
}
