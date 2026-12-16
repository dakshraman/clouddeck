"use client";

import { useCallback, useEffect, useState } from "react";
import type { PhpVersionsResponse, Site } from "@/lib/types";
import { apiFetch } from "@/components/api";
import { toast } from "@/components/ui/toaster";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { phpVersionLabel } from "@/components/format";
import { CodeXml } from "lucide-react";

interface PhpCardProps {
  domain: string;
  currentVersion: string;
  onUpdated: (site: Site) => void;
}

export function PhpCard({ domain, currentVersion, onUpdated }: PhpCardProps) {
  const [versions, setVersions] = useState<string[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [selected, setSelected] = useState(currentVersion);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setSelected(currentVersion);
  }, [currentVersion]);

  const load = useCallback(async () => {
    setLoadFailed(false);
    try {
      const data = await apiFetch<PhpVersionsResponse>("/api/php-versions");
      setVersions(data.versions);
    } catch (error) {
      setLoadFailed(true);
      toast.error("Failed to load PHP versions", {
        id: `site-php-versions-${domain}`,
        description: error instanceof Error ? error.message : "Could not fetch PHP versions",
      });
    }
  }, [domain]);

  useEffect(() => {
    void load();
  }, [load]);

  const busy = saving || versions === null;
  const unchanged = selected === currentVersion;

  async function onSave() {
    setSaving(true);
    try {
      const site = await apiFetch<Site>(`/api/sites/${encodeURIComponent(domain)}/php`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ version: selected }),
      });
      onUpdated(site);
      toast.success("PHP version updated", {
        description: `${domain} switched to ${phpVersionLabel(selected)}`,
      });
    } catch (error) {
      toast.error("Failed to switch PHP version", {
        description: error instanceof Error ? error.message : "Could not update PHP version",
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>PHP version</CardTitle>
          <CardDescription>
            Switching re-renders the nginx vhost with the selected PHP-FPM socket and reloads the
            web server; a failed reload reverts.
          </CardDescription>
        </div>
        <CodeXml size={16} className="mt-0.5 shrink-0 text-muted-foreground" aria-hidden="true" />
      </CardHeader>
      <CardBody className="grid gap-5">
        <div className="flex items-center gap-2 text-sm text-foreground/80">
          Current version:
          <Badge variant="indigo">{phpVersionLabel(currentVersion)}</Badge>
        </div>

        {loadFailed ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border/60 bg-muted/20 px-4 py-3 text-sm text-muted-foreground">
            <span>Unable to load PHP versions.</span>
            <Button variant="secondary" size="sm" onClick={() => void load()}>
              Retry
            </Button>
          </div>
        ) : versions === null ? (
          <Skeleton className="h-9 sm:max-w-xs" />
        ) : (
          <div className="grid gap-4 sm:max-w-xs">
            <div className="grid gap-1.5">
              <Label htmlFor="php-version">Version</Label>
              <Select
                id="php-version"
                value={selected}
                onChange={(event) => setSelected(event.target.value)}
                disabled={busy}
              >
                {versions.map((version) => (
                  <option key={version} value={version}>
                    {phpVersionLabel(version)}
                  </option>
                ))}
              </Select>
              <p className="text-xs text-muted-foreground">
                &quot;Static&quot; removes PHP handling for this site.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <Button
                type="button"
                loading={saving}
                disabled={busy || unchanged}
                onClick={() => void onSave()}
              >
                Save
              </Button>
            </div>
          </div>
        )}
      </CardBody>
    </Card>
  );
}
