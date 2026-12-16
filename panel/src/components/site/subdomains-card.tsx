"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { SiteSubdomain, SiteSubdomainsResponse } from "@/lib/types";
import { apiFetch, isAbortError, waitForTask } from "@/components/api";
import { toast } from "@/components/ui/toaster";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { shortDateTime } from "@/components/format";
import { Network, Trash2 } from "lucide-react";

// Mirrors the agent's subdomain rule (docs/api.md section 1.7); "www" is reserved.
const SUBDOMAIN_REGEX = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;

const JSON_HEADERS = { "Content-Type": "application/json" };

export function SubdomainsCard({ domain }: { domain: string }) {
  const base = `/api/sites/${encodeURIComponent(domain)}/subdomains`;

  const [subdomains, setSubdomains] = useState<SiteSubdomain[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [name, setName] = useState("");
  const [creating, setCreating] = useState(false);
  const [confirmName, setConfirmName] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  const controllersRef = useRef<Set<AbortController>>(new Set());

  const load = useCallback(async () => {
    setLoadFailed(false);
    try {
      const data = await apiFetch<SiteSubdomainsResponse>(base);
      setSubdomains(data.subdomains);
    } catch (error) {
      setLoadFailed(true);
      toast.error("Failed to load subdomains", {
        id: `site-subdomains-${domain}`,
        description: error instanceof Error ? error.message : "Could not fetch subdomains",
      });
    }
  }, [base, domain]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const controllers = controllersRef.current;
    return () => {
      controllers.forEach((controller) => controller.abort());
    };
  }, []);

  const busy = creating || pendingDelete !== null;

  async function onCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const candidate = name.trim().toLowerCase();
    if (candidate === "www") {
      toast.error("Reserved subdomain", { description: '"www" is reserved for the main site.' });
      return;
    }
    if (!SUBDOMAIN_REGEX.test(candidate)) {
      toast.error("Invalid subdomain", {
        description: 'Use lowercase letters, digits and hyphens (for example "blog" or "shop-1").',
      });
      return;
    }

    setCreating(true);
    const controller = new AbortController();
    controllersRef.current.add(controller);
    try {
      const { taskId } = await apiFetch<{ taskId: string }>(base, {
        method: "POST",
        headers: JSON_HEADERS,
        body: JSON.stringify({ name: candidate }),
        signal: controller.signal,
      });
      const task = await waitForTask(taskId, controller.signal);
      if (task.status === "failed") {
        toast.error(`Failed to create ${candidate}.${domain}`, {
          description: task.error ?? "Subdomain creation failed.",
        });
        return;
      }
      setName("");
      toast.success("Subdomain created", { description: `${candidate}.${domain}` });
      await load();
    } catch (error) {
      if (!isAbortError(error)) {
        toast.error("Failed to create subdomain", {
          description: error instanceof Error ? error.message : "Could not create subdomain",
        });
      }
    } finally {
      controllersRef.current.delete(controller);
      setCreating(false);
    }
  }

  async function onDelete(target: string) {
    setConfirmName(null);
    setPendingDelete(target);

    const controller = new AbortController();
    controllersRef.current.add(controller);
    try {
      const { taskId } = await apiFetch<{ taskId: string }>(
        `${base}/${encodeURIComponent(target)}`,
        { method: "DELETE", signal: controller.signal },
      );
      const task = await waitForTask(taskId, controller.signal);
      if (task.status === "failed") {
        toast.error(`Failed to delete ${target}.${domain}`, {
          description: task.error ?? "Subdomain deletion failed.",
        });
        return;
      }
      toast.success("Subdomain deleted", { description: `${target}.${domain}` });
      await load();
    } catch (error) {
      if (!isAbortError(error)) {
        toast.error(`Failed to delete ${target}.${domain}`, {
          description: error instanceof Error ? error.message : "Could not delete subdomain",
        });
      }
    } finally {
      controllersRef.current.delete(controller);
      setPendingDelete(null);
    }
  }

  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>Subdomains</CardTitle>
          <CardDescription>
            Additional hostnames served from this site&apos;s webroot, each with its own nginx
            server block and log files.
          </CardDescription>
        </div>
        <Network size={16} className="mt-0.5 shrink-0 text-muted-foreground" aria-hidden="true" />
      </CardHeader>
      <CardBody className="grid gap-5">
        <form onSubmit={onCreate} className="grid gap-4">
          <div className="grid gap-1.5 sm:max-w-md">
            <Label htmlFor="subdomain-name">Subdomain</Label>
            <div className="flex">
              <Input
                id="subdomain-name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="blog"
                autoComplete="off"
                spellCheck={false}
                disabled={busy}
                className="min-w-0 flex-1 rounded-r-none font-mono"
              />
              <span className="flex h-9 shrink-0 items-center rounded-r-lg border border-l-0 border-input bg-muted px-3 font-mono text-sm text-muted-foreground">
                .{domain}
              </span>
            </div>
            <p className="text-xs text-muted-foreground">
              Served from{" "}
              <span className="font-mono">{name.trim() === "" ? "name" : name.trim()}.{domain}</span>{" "}
              with a placeholder index page.
            </p>
          </div>

          <div>
            <Button type="submit" loading={creating} disabled={busy}>
              Add subdomain
            </Button>
          </div>
        </form>

        {loadFailed ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border/60 bg-muted/20 px-4 py-3 text-sm text-muted-foreground">
            <span>Unable to load subdomains.</span>
            <Button variant="secondary" size="sm" onClick={() => void load()}>
              Retry
            </Button>
          </div>
        ) : subdomains === null ? (
          <div className="grid gap-2">
            <Skeleton className="h-8" />
            <Skeleton className="h-8" />
          </div>
        ) : subdomains.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No subdomains yet. Add one to serve an extra hostname from this site.
          </p>
        ) : (
          <div className="overflow-x-auto border-t border-border">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-xs text-muted-foreground">
                  <th className="py-3 pr-5 text-left font-medium">Name</th>
                  <th className="py-3 pr-5 text-left font-medium">Hostname</th>
                  <th className="py-3 pr-5 text-left font-medium">Created</th>
                  <th className="py-3 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody>
                {subdomains.map((subdomain) => {
                  const deleting = pendingDelete === subdomain.name;
                  const confirming = confirmName === subdomain.name;
                  return (
                    <tr key={subdomain.name} className="border-t border-border">
                      <td className="py-3 pr-5 font-mono text-foreground">{subdomain.name}</td>
                      <td className="py-3 pr-5 font-mono text-muted-foreground">
                        <span className="break-all">{subdomain.name}.{domain}</span>
                      </td>
                      <td className="py-3 pr-5 text-muted-foreground">
                        {shortDateTime(subdomain.createdAt)}
                      </td>
                      <td className="py-3">
                        <div className="flex items-center justify-end gap-2">
                          {deleting ? (
                            <span className="flex items-center gap-2 text-xs text-muted-foreground">
                              <Spinner size={14} className="text-muted-foreground" />
                              deleting…
                            </span>
                          ) : confirming ? (
                            <>
                              <span className="text-xs text-muted-foreground">Delete?</span>
                              <Button
                                variant="danger"
                                size="sm"
                                onClick={() => void onDelete(subdomain.name)}
                              >
                                Confirm
                              </Button>
                              <Button variant="ghost" size="sm" onClick={() => setConfirmName(null)}>
                                Cancel
                              </Button>
                            </>
                          ) : (
                            <Button
                              variant="ghost"
                              size="sm"
                              className="text-muted-foreground hover:text-red-400"
                              disabled={busy}
                              onClick={() => setConfirmName(subdomain.name)}
                              aria-label={`Delete ${subdomain.name}.${domain}`}
                            >
                              <Trash2 size={14} aria-hidden="true" />
                              Delete
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </CardBody>
    </Card>
  );
}
