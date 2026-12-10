"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { apiFetch, apiPost } from "@/components/api";
import { shortDateTime } from "@/components/format";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { ExternalLink, GitBranch, Trash2 } from "lucide-react";

interface BranchPreview {
  slug: string;
  branch: string;
  previewDomain: string;
  root: string;
  vhostPath: string;
  status: string;
  createdAt: string;
}

interface BranchPreviewsResponse {
  previews: BranchPreview[];
}

export function BranchPreviewsCard({ domain }: { domain: string }) {
  const base = `/api/sites/${encodeURIComponent(domain)}/previews`;

  const [previews, setPreviews] = useState<BranchPreview[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [branch, setBranch] = useState("");
  const [previewDomain, setPreviewDomain] = useState("");
  const [creating, setCreating] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    try {
      const data = await apiFetch<BranchPreviewsResponse>(base);
      setPreviews(data.previews);
      setLoadError(null);
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "Failed to load branch previews");
    }
  }, [base]);

  useEffect(() => {
    void load();
  }, [load]);

  const busy = creating || pendingDelete !== null;

  async function onCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const targetBranch = branch.trim();
    if (!targetBranch) {
      setFormError("Enter a Git branch name (for example feat/new-ui).");
      return;
    }

    setCreating(true);
    setFormError(null);
    try {
      await apiPost<BranchPreview>(base, {
        branch: targetBranch,
        previewDomain: previewDomain.trim().toLowerCase(),
      });
      setBranch("");
      setPreviewDomain("");
      await load();
    } catch (error) {
      setFormError(error instanceof Error ? error.message : "Failed to create branch preview");
    } finally {
      setCreating(false);
    }
  }

  async function onDelete(slug: string) {
    setPendingDelete(slug);
    setRowErrors((prev) => {
      const next = { ...prev };
      delete next[slug];
      return next;
    });

    try {
      await apiFetch(`${base}/${encodeURIComponent(slug)}`, { method: "DELETE" });
      await load();
    } catch (error) {
      setRowErrors((prev) => ({
        ...prev,
        [slug]: error instanceof Error ? error.message : `Failed to tear down preview ${slug}`,
      }));
    } finally {
      setPendingDelete(null);
    }
  }

  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>Branch Previews</CardTitle>
          <CardDescription>
            Spin up isolated Nginx preview environments from Git branches for{" "}
            <span className="font-mono">{domain}</span>.
          </CardDescription>
        </div>
        <GitBranch size={16} className="mt-0.5 shrink-0 text-muted-foreground" aria-hidden="true" />
      </CardHeader>
      <CardBody className="grid gap-5">
        <form onSubmit={onCreate} className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
          <div className="grid gap-1.5">
            <Label htmlFor="preview-branch">Git branch</Label>
            <Input
              id="preview-branch"
              placeholder="feat/new-ui"
              value={branch}
              onChange={(event) => {
                setBranch(event.target.value);
                setFormError(null);
              }}
              disabled={busy}
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="preview-domain">Preview domain (optional)</Label>
            <Input
              id="preview-domain"
              placeholder={`feat-new-ui.${domain}`}
              value={previewDomain}
              onChange={(event) => {
                setPreviewDomain(event.target.value);
                setFormError(null);
              }}
              disabled={busy}
            />
          </div>
          <Button type="submit" disabled={busy}>
            {creating ? (
              <>
                <Spinner size={14} /> Creating…
              </>
            ) : (
              "Create preview"
            )}
          </Button>
        </form>

        {formError && <Alert variant="error">{formError}</Alert>}

        {loadError ? (
          <Alert variant="error">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span>{loadError}</span>
              <Button variant="secondary" size="sm" onClick={() => void load()}>
                Retry
              </Button>
            </div>
          </Alert>
        ) : previews === null ? (
          <div className="grid gap-2">
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
          </div>
        ) : previews.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No active branch previews. Create one above to deploy an isolated preview URL.
          </p>
        ) : (
          <div className="grid gap-2.5">
            {previews.map((item) => {
              const deleting = pendingDelete === item.slug;
              const url = `http://${item.previewDomain}`;
              return (
                <div
                  key={item.slug}
                  className="grid gap-2 rounded-lg border border-border/70 bg-background/40 px-3.5 py-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0 grid gap-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <a
                          href={url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 font-mono text-sm font-medium text-foreground hover:underline"
                        >
                          {item.previewDomain}
                          <ExternalLink size={13} className="shrink-0 text-muted-foreground" />
                        </a>
                        <Badge variant="green">{item.status || "active"}</Badge>
                      </div>
                      <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                        <span>
                          Branch: <span className="font-mono text-foreground">{item.branch}</span>
                        </span>
                        <span>Created {shortDateTime(item.createdAt)}</span>
                      </div>
                    </div>
                    <Button
                      variant="danger"
                      size="sm"
                      disabled={busy}
                      onClick={() => void onDelete(item.slug)}
                    >
                      {deleting ? (
                        <>
                          <Spinner size={14} /> Tearing down…
                        </>
                      ) : (
                        <>
                          <Trash2 size={14} /> Tear down
                        </>
                      )}
                    </Button>
                  </div>
                  {rowErrors[item.slug] && (
                    <Alert variant="error">{rowErrors[item.slug]}</Alert>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </CardBody>
    </Card>
  );
}
