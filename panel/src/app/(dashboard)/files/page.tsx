"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import type { Site, SiteListResponse } from "@/lib/types";
import { apiFetch } from "@/components/api";
import { toast } from "@/components/ui/toaster";
import { Button, buttonClass } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { FileBrowser } from "@/components/files/file-browser";
import { FolderOpen, Globe, HardDrive } from "lucide-react";

type LoadState = "loading" | "ready" | "error";
type ScopeMode = "server" | "site";

export default function FilesPage() {
  const [scope, setScope] = useState<ScopeMode>("server");
  const [sites, setSites] = useState<Site[] | null>(null);
  const [state, setState] = useState<LoadState>("loading");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [selectedSite, setSelectedSite] = useState<string | null>(null);

  const load = useCallback(async () => {
    setState("loading");
    setErrorMessage(null);
    try {
      const data = await apiFetch<SiteListResponse>("/api/sites");
      setSites(data.sites);
      setState("ready");
      toast.dismiss("files-sites-load-error");
    } catch (error) {
      const msg = error instanceof Error ? error.message : "Failed to load sites";
      setState("error");
      setErrorMessage(msg);
      toast.error("Failed to load sites", {
        id: "files-sites-load-error",
        description: msg,
        action: { label: "Retry", onClick: () => void load() },
      });
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Keep the selection valid when the site list changes: fall back to the first site.
  const activeSite = useMemo(() => {
    if (!sites || sites.length === 0) return null;
    if (selectedSite && sites.some((site) => site.domain === selectedSite)) return selectedSite;
    return sites[0].domain;
  }, [sites, selectedSite]);

  return (
    <>
      <PageHeader
        title="Files"
        description="Browse and manage files across the server or inside any site webroot."
      />

      {/* Scope Toggle & Site Selector */}
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div className="grid gap-1.5">
          <span className="text-xs font-medium text-muted-foreground">Scope</span>
          <div
            role="group"
            aria-label="File manager scope"
            className="inline-flex rounded-lg border border-border bg-card p-1"
          >
            <button
              type="button"
              aria-pressed={scope === "server"}
              onClick={() => setScope("server")}
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                scope === "server"
                  ? "bg-brand/15 text-brand"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <HardDrive size={14} aria-hidden="true" />
              Server Root (<span className="font-mono">/</span>)
            </button>
            <button
              type="button"
              aria-pressed={scope === "site"}
              onClick={() => setScope("site")}
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                scope === "site"
                  ? "bg-brand/15 text-brand"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Globe size={14} aria-hidden="true" />
              Site Webroot
            </button>
          </div>
        </div>

        {scope === "site" && state === "ready" && activeSite ? (
          <div className="grid min-w-[240px] flex-1 gap-1.5 sm:max-w-xs">
            <Label htmlFor="files-site">Site</Label>
            <Select
              id="files-site"
              value={activeSite}
              onChange={(event) => setSelectedSite(event.target.value)}
            >
              {sites?.map((site) => (
                <option key={site.domain} value={site.domain}>
                  {site.domain}
                </option>
              ))}
            </Select>
          </div>
        ) : null}
      </div>

      {scope === "server" ? (
        <FileBrowser key="server-root" mode="server" embedded />
      ) : state === "error" ? (
        <EmptyState
          icon={FolderOpen}
          title="Unable to load sites"
          description={errorMessage ?? "Failed to load sites"}
          action={
            <Button variant="secondary" size="md" onClick={() => void load()}>
              Retry
            </Button>
          }
        />
      ) : state === "loading" ? (
        <Card className="p-5">
          <div className="grid gap-3">
            <Skeleton className="h-8" />
            <Skeleton className="h-8" />
            <Skeleton className="h-8" />
          </div>
        </Card>
      ) : sites && sites.length === 0 ? (
        <EmptyState
          icon={FolderOpen}
          title="No sites yet"
          description="Create a site first, or switch to Server Root (/) to browse the server."
          action={
            <Link href="/sites" className={buttonClass("secondary", "md")}>
              Go to sites
            </Link>
          }
        />
      ) : activeSite ? (
        <FileBrowser key={activeSite} domain={activeSite} mode="site" embedded />
      ) : null}
    </>
  );
}
