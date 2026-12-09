import { NextResponse, type NextRequest } from "next/server";
import { agentFetch } from "@/lib/agent";
import { decodeDomainParam, handleRoute, json, requireAuth } from "@/lib/http";
import { resolveMailDomain } from "@/app/api/mail/shared";
import type { DeliverabilityReport } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ domain: string }>;
}

export async function GET(_req: NextRequest, ctx: RouteContext): Promise<NextResponse> {
  return handleRoute(async () => {
    await requireAuth();

    const { domain: raw } = await ctx.params;
    const domain = resolveMailDomain(decodeDomainParam(raw));

    const report = await agentFetch<DeliverabilityReport>(
      `/v1/mail/deliverability/${encodeURIComponent(domain)}`,
    );
    return json(report);
  });
}

export async function POST(_req: NextRequest, ctx: RouteContext): Promise<NextResponse> {
  return handleRoute(async () => {
    await requireAuth();

    const { domain: raw } = await ctx.params;
    const domain = resolveMailDomain(decodeDomainParam(raw));

    const report = await agentFetch<DeliverabilityReport>(
      `/v1/mail/deliverability/${encodeURIComponent(domain)}/fix`,
      { method: "POST" },
    );
    return json(report);
  });
}
