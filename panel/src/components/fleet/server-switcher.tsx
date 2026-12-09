"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { Check, ChevronDown, Server, Settings } from "lucide-react";
import type { FleetNode, FleetNodesResponse } from "@/lib/types";
import { apiFetch, apiPost } from "@/components/api";
import { cn } from "@/components/ui/cn";

const LOCAL_LABEL = "Primary Controller (Local)";

function statusDotClass(status: FleetNode["status"]): string {
  if (status === "online") return "bg-emerald-500";
  if (status === "degraded") return "bg-amber-500";
  return "bg-red-500";
}

export function ServerSwitcher() {
  const router = useRouter();
  const [nodes, setNodes] = useState<FleetNode[]>([]);
  const [activeNodeId, setActiveNodeId] = useState<string | null>(null);
  const [switching, setSwitching] = useState(false);

  useEffect(() => {
    let cancelled = false;

    Promise.allSettled([
      apiFetch<FleetNodesResponse>("/api/fleet/nodes"),
      apiFetch<{ nodeId: string | null }>("/api/fleet/active"),
    ]).then(([nodesResult, activeResult]) => {
      if (cancelled) return;

      if (nodesResult.status === "fulfilled" && Array.isArray(nodesResult.value.nodes)) {
        const remoteNodes = nodesResult.value.nodes.filter(
          (node) => node.id !== "node_primary" && node.id !== "local",
        );
        setNodes(remoteNodes);
      }

      if (activeResult.status === "fulfilled") {
        const id = activeResult.value.nodeId;
        setActiveNodeId(id && id !== "node_primary" ? id : null);
      }
    });

    return () => {
      cancelled = true;
    };
  }, []);

  const activeRemoteNode = activeNodeId ? nodes.find((n) => n.id === activeNodeId) : undefined;
  const currentName = activeRemoteNode ? activeRemoteNode.name : LOCAL_LABEL;
  const currentStatus: FleetNode["status"] = activeRemoteNode ? activeRemoteNode.status : "online";

  async function handleSelectNode(nodeId: string | null) {
    if (switching || nodeId === activeNodeId) return;
    setSwitching(true);
    try {
      const res = await apiPost<{ nodeId: string | null }>("/api/fleet/active", { nodeId });
      setActiveNodeId(res.nodeId ?? null);
      router.refresh();
    } catch {
      // Keep current selection if switching failed
    } finally {
      setSwitching(false);
    }
  }

  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <button
          type="button"
          disabled={switching}
          className="flex items-center gap-2 rounded-lg border border-border/80 bg-muted/40 hover:bg-muted/70 px-2.5 py-1.5 text-xs font-medium text-foreground transition-colors cursor-pointer outline-none focus:ring-1 focus:ring-brand disabled:opacity-60"
          aria-label="Switch active fleet node"
        >
          <div className="flex items-center gap-1.5">
            <span className={cn("h-2 w-2 rounded-full", statusDotClass(currentStatus))} />
            <Server size={13} className="text-muted-foreground" />
            <span className="font-medium text-foreground max-w-[120px] sm:max-w-[160px] truncate">
              {currentName}
            </span>
          </div>
          <ChevronDown size={12} className="text-muted-foreground ml-0.5" />
        </button>
      </DropdownMenu.Trigger>

      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="start"
          sideOffset={6}
          className="z-50 min-w-[260px] max-w-[320px] rounded-xl border border-border bg-card p-1.5 shadow-xl animate-in fade-in-80 zoom-in-95"
        >
          <div className="px-2 py-1.5 border-b border-border/60 mb-1">
            <p className="text-[10px] font-medium text-muted-foreground">
              Cluster Fleet Nodes ({1 + nodes.length})
            </p>
          </div>

          <div className="max-h-60 overflow-y-auto space-y-0.5">
            <DropdownMenu.Item
              onSelect={() => void handleSelectNode(null)}
              className={cn(
                "flex items-center justify-between rounded-lg px-2.5 py-2 text-xs transition-colors cursor-pointer outline-none",
                activeNodeId === null
                  ? "bg-brand/10 text-brand font-medium"
                  : "text-foreground hover:bg-muted/50",
              )}
            >
              <div className="flex flex-col min-w-0 pr-2">
                <div className="flex items-center gap-1.5">
                  <span className="h-1.5 w-1.5 rounded-full shrink-0 bg-emerald-500" />
                  <span className="truncate font-medium text-foreground">{LOCAL_LABEL}</span>
                </div>
                <span className="text-[10px] text-muted-foreground font-mono pl-3">
                  Local controller
                </span>
              </div>

              {activeNodeId === null && <Check size={14} className="text-brand shrink-0" />}
            </DropdownMenu.Item>

            {nodes.map((node) => {
              const isSelected = node.id === activeNodeId;
              return (
                <DropdownMenu.Item
                  key={node.id}
                  onSelect={() => void handleSelectNode(node.id)}
                  className={cn(
                    "flex items-center justify-between rounded-lg px-2.5 py-2 text-xs transition-colors cursor-pointer outline-none",
                    isSelected
                      ? "bg-brand/10 text-brand font-medium"
                      : "text-foreground hover:bg-muted/50",
                  )}
                >
                  <div className="flex flex-col min-w-0 pr-2">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={cn(
                          "h-1.5 w-1.5 rounded-full shrink-0",
                          statusDotClass(node.status),
                        )}
                      />
                      <span className="truncate font-medium text-foreground">{node.name}</span>
                    </div>
                    <span className="text-[10px] text-muted-foreground font-mono pl-3">
                      {node.host}:{node.port}
                      {node.latencyMs ? ` • ${node.latencyMs}ms` : ""}
                    </span>
                  </div>

                  {isSelected && <Check size={14} className="text-brand shrink-0" />}
                </DropdownMenu.Item>
              );
            })}
          </div>

          <DropdownMenu.Separator className="my-1 h-px bg-border/60" />

          <DropdownMenu.Item asChild>
            <Link
              href="/servers"
              className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground transition-colors cursor-pointer"
            >
              <Settings size={13} />
              <span>Manage Fleet Nodes...</span>
            </Link>
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
