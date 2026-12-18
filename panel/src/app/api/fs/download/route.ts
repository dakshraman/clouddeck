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

function getMimeType(filename: string): string {
  const lower = filename.toLowerCase();
  const ext = lower.split(".").pop() || "";
  const mimeTypes: Record<string, string> = {
    // Images
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    gif: "image/gif",
    svg: "image/svg+xml",
    webp: "image/webp",
    ico: "image/x-icon",
    bmp: "image/bmp",
    avif: "image/avif",
    // Documents
    pdf: "application/pdf",
    // Media
    mp4: "video/mp4",
    webm: "video/webm",
    ogv: "video/ogg",
    mov: "video/quicktime",
    m4v: "video/x-m4v",
    mp3: "audio/mpeg",
    wav: "audio/wav",
    ogg: "audio/ogg",
    aac: "audio/aac",
    flac: "audio/flac",
    m4a: "audio/mp4",
    // Fonts
    woff: "font/woff",
    woff2: "font/woff2",
    ttf: "font/ttf",
    otf: "font/otf",
    // Text / Code
    txt: "text/plain; charset=utf-8",
    log: "text/plain; charset=utf-8",
    md: "text/markdown; charset=utf-8",
    html: "text/html; charset=utf-8",
    htm: "text/html; charset=utf-8",
    css: "text/css; charset=utf-8",
    js: "application/javascript; charset=utf-8",
    mjs: "application/javascript; charset=utf-8",
    ts: "text/plain; charset=utf-8",
    tsx: "text/plain; charset=utf-8",
    jsx: "text/plain; charset=utf-8",
    json: "application/json; charset=utf-8",
    xml: "application/xml; charset=utf-8",
    php: "text/plain; charset=utf-8",
    py: "text/plain; charset=utf-8",
    sh: "text/plain; charset=utf-8",
    sql: "text/plain; charset=utf-8",
    env: "text/plain; charset=utf-8",
    yaml: "text/yaml; charset=utf-8",
    yml: "text/yaml; charset=utf-8",
    ini: "text/plain; charset=utf-8",
    conf: "text/plain; charset=utf-8",
    editorconfig: "text/plain; charset=utf-8",
    gitattributes: "text/plain; charset=utf-8",
    gitignore: "text/plain; charset=utf-8",
    dockerignore: "text/plain; charset=utf-8",
    dockerfile: "text/plain; charset=utf-8",
    htaccess: "text/plain; charset=utf-8",
    npmrc: "text/plain; charset=utf-8",
    nvmrc: "text/plain; charset=utf-8",
    lock: "text/plain; charset=utf-8",
    toml: "text/plain; charset=utf-8",
    csv: "text/csv; charset=utf-8",
    tsv: "text/tab-separated-values; charset=utf-8",
    jsonl: "application/json; charset=utf-8",
    vue: "text/plain; charset=utf-8",
    svelte: "text/plain; charset=utf-8",
  };
  if (mimeTypes[ext]) return mimeTypes[ext];
  if (
    lower.startsWith(".env") ||
    lower.startsWith(".") ||
    lower === "makefile" ||
    lower === "gnumakefile" ||
    lower === "artisan" ||
    lower === "license" ||
    lower === "licence" ||
    lower === "changelog" ||
    lower === "dockerfile" ||
    lower === "containerfile" ||
    lower === "procfile" ||
    lower === "gemfile" ||
    lower === "rakefile" ||
    lower === "caddyfile" ||
    lower === ".htaccess"
  ) {
    return "text/plain; charset=utf-8";
  }
  return "application/octet-stream";
}

export async function GET(req: NextRequest): Promise<NextResponse> {
  return handleRoute(async () => {
    await requireAuth();

    const path = req.nextUrl.searchParams.get("path");
    if (!isValidServerPath(path)) {
      throw new HttpError(400, "invalid path", "invalid_path");
    }

    const inline = req.nextUrl.searchParams.get("inline") === "true";
    const query = new URLSearchParams({ path });
    const agentPath = `/v1/fs/download?${query}`;
    const target = await resolveAgentTarget(agentPath);

    let res: Response;
    try {
      res = await fetch(target.url + agentPath, {
        headers: agentHeaders(undefined, target.token),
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
    const filename = path.split("/").pop() || "download";

    if (inline) {
      headers.set("Content-Disposition", `inline; filename="${filename}"`);
      headers.set("Content-Type", getMimeType(filename));
      headers.set("Cache-Control", "private, no-cache, no-store, must-revalidate");
      headers.set(
        "Content-Security-Policy",
        "sandbox allow-forms allow-modals; default-src 'none'; img-src 'self' data: blob:; media-src 'self' data: blob:; style-src 'unsafe-inline'; font-src 'self' data:;",
      );
      headers.set("X-Content-Type-Options", "nosniff");
    } else {
      const contentType = res.headers.get("content-type");
      if (contentType) headers.set("Content-Type", contentType);
      const disposition = res.headers.get("content-disposition");
      if (disposition) headers.set("Content-Disposition", disposition);
    }

    return new NextResponse(res.body ?? null, { status: res.status, headers });
  });
}
