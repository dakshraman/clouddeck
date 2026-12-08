import { NextResponse, type NextRequest } from "next/server";
import { agentFetch } from "@/lib/agent";
import { handleRoute, requireAuth } from "@/lib/http";
import type { PmaLoginCookie, PmaLoginResponse, PmaStatusResponse } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function requestHostname(request: NextRequest): string {
  const forwarded = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  const raw = (forwarded || request.headers.get("host") || request.nextUrl.hostname).trim();
  try {
    const hostname = new URL(`http://${raw}`).hostname;
    return hostname.includes(":") && !hostname.startsWith("[") ? `[${hostname}]` : hostname;
  } catch {
    return request.nextUrl.hostname;
  }
}

// phpMyAdmin already percent-encodes its cookie values. Using Next's cookie
// serializer here would encode them a second time and break authentication.
function rawSetCookie(cookie: PmaLoginCookie, path: string): string {
  const name = cookie.name.replace(/[^!#$%&'*+\-.^_`|~0-9A-Za-z]/g, "");
  const value = cookie.value.replace(/[\r\n;]/g, "");
  const parts = [`${name}=${value}`, `Path=${path}`];
  if (cookie.maxAge && cookie.maxAge > 0) parts.push(`Max-Age=${cookie.maxAge}`);
  if (cookie.httpOnly ?? true) parts.push("HttpOnly");
  if (cookie.secure) parts.push("Secure");
  if (cookie.sameSite) {
    parts.push(`SameSite=${cookie.sameSite[0].toUpperCase()}${cookie.sameSite.slice(1)}`);
  }
  return parts.join("; ");
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  return handleRoute(async () => {
    await requireAuth();
    const db = request.nextUrl.searchParams.get("db")?.trim();
    try {
      const login = await agentFetch<PmaLoginResponse>("/v1/phpmyadmin/login", { method: "POST" });
      const rawPath = login.urlPath || "/";
      const cleanPath = rawPath.endsWith("/") ? rawPath : `${rawPath}/`;
      // Deep link to the specific database structure page when db parameter is provided
      const targetPath = db
        ? `${cleanPath}index.php?route=/database/structure&db=${encodeURIComponent(db)}`
        : rawPath;
      const target = `/api/phpmyadmin/proxy${targetPath.startsWith("/") ? targetPath : `/${targetPath}`}`;
      const response = new NextResponse(null, { status: 302 });
      response.headers.set("Location", target);
      response.headers.set("Cache-Control", "no-store");
      const rawCookiePath = (login.urlPath || "/").replace(/[\r\n;]/g, "");
      const cookiePath = `/api/phpmyadmin/proxy${rawCookiePath.startsWith("/") ? rawCookiePath : `/${rawCookiePath}`}`;
      for (const cookie of login.cookies) {
        if (cookie.name) response.headers.append("Set-Cookie", rawSetCookie(cookie, cookiePath));
      }
      if (db) {
        response.headers.append(
          "Set-Cookie",
          `pma_single_db=${encodeURIComponent(db)}; Path=/api/phpmyadmin/proxy; SameSite=Lax`,
        );
      } else {
        response.headers.append(
          "Set-Cookie",
          "pma_single_db=; Path=/api/phpmyadmin/proxy; Max-Age=0; SameSite=Lax",
        );
      }
      return response;
    } catch (error) {
      // Auto-login needs password auth. If the agent's MySQL root only accepts
      // unix_socket, still send the browser to phpMyAdmin's login form.
      const status = await agentFetch<PmaStatusResponse>("/v1/phpmyadmin/status");
      if (!status.installed || typeof status.port !== "number" || !status.urlPath) throw error;
      const rawPath = status.urlPath || "/";
      const cleanPath = rawPath.endsWith("/") ? rawPath : `${rawPath}/`;
      const targetPath = db
        ? `${cleanPath}index.php?route=/database/structure&db=${encodeURIComponent(db)}`
        : rawPath;
      const target = `/api/phpmyadmin/proxy${targetPath.startsWith("/") ? targetPath : `/${targetPath}`}`;
      const response = new NextResponse(null, { status: 302 });
      response.headers.set("Location", target);
      response.headers.set("Cache-Control", "no-store");
      if (db) {
        response.headers.append(
          "Set-Cookie",
          `pma_single_db=${encodeURIComponent(db)}; Path=/api/phpmyadmin/proxy; SameSite=Lax`,
        );
      } else {
        response.headers.append(
          "Set-Cookie",
          "pma_single_db=; Path=/api/phpmyadmin/proxy; Max-Age=0; SameSite=Lax",
        );
      }
      return response;
    }
  });
}
