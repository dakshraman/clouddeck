"use client";

import { useCallback, useEffect, useState } from "react";
import type { WafInfo } from "@/lib/types";
import { apiFetch } from "@/components/api";
import { toast } from "@/components/ui/toaster";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Shield } from "lucide-react";

function engineLabel(engine: string): string {
  switch (engine) {
    case "nginx-rules":
      return "nginx rules";
    case "modsecurity":
      return "ModSecurity";
    default:
      return engine || "unknown";
  }
}

export function WafCard({ domain }: { domain: string }) {
  const base = `/api/sites/${encodeURIComponent(domain)}/waf`;

  const [info, setInfo] = useState<WafInfo | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [toggling, setToggling] = useState(false);

  const load = useCallback(async () => {
    setLoadFailed(false);
    try {
      const data = await apiFetch<WafInfo>(base);
      setInfo(data);
    } catch (error) {
      setLoadFailed(true);
      toast.error("Failed to load WAF status", {
        id: `site-waf-${domain}`,
        description: error instanceof Error ? error.message : "Could not fetch WAF status",
      });
    }
  }, [base, domain]);

  useEffect(() => {
    void load();
  }, [load]);

  async function onToggle(enabled: boolean) {
    setToggling(true);
    try {
      const data = await apiFetch<WafInfo>(base, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled }),
      });
      setInfo(data);
      toast.success(data.enabled ? "WAF enabled" : "WAF disabled", { description: domain });
    } catch (error) {
      toast.error("Failed to update WAF setting", {
        description: error instanceof Error ? error.message : "Could not update WAF",
      });
    } finally {
      setToggling(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>WAF (ModSecurity)</CardTitle>
          <CardDescription>
            Web application firewall for <span className="font-mono">{domain}</span>. Toggling
            re-renders the nginx vhost and reloads the web server; a failed reload reverts.
          </CardDescription>
        </div>
        <Shield size={16} className="mt-0.5 shrink-0 text-muted-foreground" aria-hidden="true" />
      </CardHeader>
      <CardBody className="grid gap-4">
        {loadFailed ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border/60 bg-muted/20 px-4 py-3 text-sm text-muted-foreground">
            <span>Unable to load WAF status.</span>
            <Button variant="secondary" size="sm" onClick={() => void load()}>
              Retry
            </Button>
          </div>
        ) : info === null ? (
          <div className="grid gap-2">
            <Skeleton className="h-5 w-48" />
            <Skeleton className="h-5 w-64" />
          </div>
        ) : (
          <>
            <label className="flex items-center gap-2.5">
              <input
                type="checkbox"
                checked={info.enabled}
                disabled={toggling}
                onChange={(event) => void onToggle(event.target.checked)}
                className="h-4 w-4 cursor-pointer rounded border-input bg-background/60 accent-brand disabled:cursor-not-allowed disabled:opacity-50"
              />
              <span className="text-sm text-foreground">
                {info.enabled ? "WAF enabled" : "WAF disabled"}
              </span>
              {toggling ? <span className="text-xs text-muted-foreground">saving…</span> : null}
            </label>

            <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
              Engine:
              <Badge variant="indigo">{engineLabel(info.engine)}</Badge>
            </div>

            {info.note ? <p className="text-xs text-muted-foreground">{info.note}</p> : null}
          </>
        )}
      </CardBody>
    </Card>
  );
}
