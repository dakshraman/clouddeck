import { NextResponse, type NextRequest } from "next/server";

export interface LocalProxyOptions {
  targetOrigin: string;
  targetPath: string;
  proxyBase: string;
  rewritePrefix?: string;
}

const HOP_BY_HOP_HEADERS = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "content-encoding",
  "content-length",
]);

function rewriteSetCookie(cookie: string, proxyBase: string): string {
  const base = proxyBase.endsWith("/") ? proxyBase.slice(0, -1) : proxyBase;
  let updated = cookie.replace(/;\s*Domain=[^;]*/gi, "");
  if (/;\s*Path=/i.test(updated)) {
    updated = updated.replace(/;\s*Path=([^;]*)/gi, (_match, rawPath: string) => {
      const p = rawPath.trim();
      if (!p || p === "/") return `; Path=${base}/`;
      if (p.startsWith(base)) return `; Path=${p}`;
      return `; Path=${base}${p.startsWith("/") ? p : `/${p}`}`;
    });
  } else {
    updated += `; Path=${base}/`;
  }
  return updated;
}

function rewriteLocation(location: string, targetOrigin: string, proxyBase: string): string {
  const base = proxyBase.endsWith("/") ? proxyBase.slice(0, -1) : proxyBase;
  if (location.startsWith(targetOrigin)) {
    const rest = location.slice(targetOrigin.length);
    return `${base}${rest.startsWith("/") ? rest : `/${rest}`}`;
  }
  if (location.startsWith("/") && !location.startsWith("//") && !location.startsWith(base)) {
    return `${base}${location}`;
  }
  return location;
}

export async function proxyLocalHttp(
  request: NextRequest,
  options: LocalProxyOptions,
): Promise<NextResponse> {
  const { targetOrigin, targetPath, proxyBase, rewritePrefix } = options;
  const normalizedTargetPath = targetPath.startsWith("/") ? targetPath : `/${targetPath}`;
  const targetUrl = `${targetOrigin}${normalizedTargetPath}${request.nextUrl.search}`;

  const headers = new Headers();
  for (const name of ["accept", "accept-language", "content-type", "cookie", "user-agent", "x-requested-with"]) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  headers.set("host", new URL(targetOrigin).host);

  const method = request.method.toUpperCase();
  const hasBody = method !== "GET" && method !== "HEAD";
  const body = hasBody ? await request.arrayBuffer() : undefined;

  let upstream: Response;
  try {
    upstream = await fetch(targetUrl, {
      method,
      headers,
      body,
      redirect: "manual",
    });
  } catch (error) {
    return NextResponse.json(
      {
        error: {
          code: "upstream_unreachable",
          message: error instanceof Error ? error.message : "Failed to reach local database viewer",
        },
      },
      { status: 502 },
    );
  }

  const responseHeaders = new Headers();
  upstream.headers.forEach((value, key) => {
    const lower = key.toLowerCase();
    if (HOP_BY_HOP_HEADERS.has(lower) || lower === "set-cookie" || lower === "location") {
      return;
    }
    responseHeaders.set(key, value);
  });

  const location = upstream.headers.get("location");
  if (location) {
    responseHeaders.set("location", rewriteLocation(location, targetOrigin, proxyBase));
  }

  const getSetCookie = (upstream.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
  const setCookies = typeof getSetCookie === "function" ? getSetCookie.call(upstream.headers) : [];
  for (const cookie of setCookies) {
    responseHeaders.append("set-cookie", rewriteSetCookie(cookie, proxyBase));
  }
  if (setCookies.length === 0) {
    const singleCookie = upstream.headers.get("set-cookie");
    if (singleCookie) {
      responseHeaders.append("set-cookie", rewriteSetCookie(singleCookie, proxyBase));
    }
  }

  const contentType = (upstream.headers.get("content-type") ?? "").toLowerCase();
  const isTextLike =
    Boolean(rewritePrefix) &&
    (contentType.includes("text/html") ||
      contentType.includes("text/css") ||
      contentType.includes("javascript"));

  if (isTextLike && rewritePrefix) {
    const base = proxyBase.endsWith("/") ? proxyBase.slice(0, -1) : proxyBase;
    const cleanPrefix = rewritePrefix.startsWith("/") ? rewritePrefix : `/${rewritePrefix}`;
    const text = await upstream.text();
    const rewritten = text.split(cleanPrefix).join(`${base}${cleanPrefix}`);
    return new NextResponse(rewritten, {
      status: upstream.status,
      headers: responseHeaders,
    });
  }

  const payload = method === "HEAD" ? null : await upstream.arrayBuffer();
  return new NextResponse(payload, {
    status: upstream.status,
    headers: responseHeaders,
  });
}
