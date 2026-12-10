"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { apiFetch } from "@/components/api";
import { Alert } from "@/components/ui/alert";
import { Badge, type BadgeVariant } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { History, RefreshCw, Search } from "lucide-react";

interface AuditRecord {
  ts: string;
  action: string;
  params?: Record<string, unknown> | null;
  result: string;
  error?: string;
}

interface AuditResponse {
  records: AuditRecord[];
}

const ACTION_FILTERS = [
  { value: "", label: "All actions" },
  { value: "site", label: "Sites" },
  { value: "firewall", label: "Firewall" },
  { value: "security", label: "Security" },
  { value: "ssl", label: "SSL" },
  { value: "mysql", label: "MySQL" },
  { value: "postgres", label: "PostgreSQL" },
  { value: "backup", label: "Backups" },
  { value: "service", label: "Services" },
  { value: "cron", label: "Cron" },
  { value: "ssh", label: "SSH" },
  { value: "system", label: "System" },
];

function resultVariant(result: string): BadgeVariant {
  switch (result) {
    case "accepted":
      return "green";
    case "rejected":
      return "red";
    default:
      return "neutral";
  }
}

function formatTimestamp(ts: string): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return ts;
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function formatParams(params?: Record<string, unknown> | null): string {
  if (!params) return "—";
  const entries = Object.entries(params);
  if (entries.length === 0) return "—";
  return entries
    .map(([k, v]) => {
      const val = typeof v === "string" ? v : JSON.stringify(v);
      return `${k}=${val}`;
    })
    .join(" · ");
}

export function AuditLogCard() {
  const [records, setRecords] = useState<AuditRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actionFilter, setActionFilter] = useState("");
  const [queryInput, setQueryInput] = useState("");
  const [appliedQuery, setAppliedQuery] = useState("");

  const load = useCallback(async (action: string, q: string, showSpinner = false) => {
    if (showSpinner) setRefreshing(true);
    try {
      const params = new URLSearchParams({ limit: "100" });
      if (action) params.set("action", action);
      if (q) params.set("q", q);
      const data = await apiFetch<AuditResponse>(`/api/audit?${params.toString()}`);
      setRecords(Array.isArray(data.records) ? data.records : []);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load audit logs");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void load(actionFilter, appliedQuery, false);
  }, [actionFilter, appliedQuery, load]);

  function handleSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setAppliedQuery(queryInput.trim());
  }

  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>Audit log</CardTitle>
          <CardDescription>Recent mutation decisions recorded by the host agent.</CardDescription>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void load(actionFilter, appliedQuery, true)}
            loading={refreshing}
          >
            <RefreshCw size={14} className="mr-1.5" aria-hidden="true" />
            Refresh
          </Button>
          <History size={16} className="shrink-0 text-muted-foreground" aria-hidden="true" />
        </div>
      </CardHeader>

      <CardBody className="grid gap-4">
        <form onSubmit={handleSearch} className="flex flex-wrap items-center gap-2.5">
          <div className="relative min-w-[220px] flex-1">
            <Search
              size={14}
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              value={queryInput}
              onChange={(event) => setQueryInput(event.target.value)}
              placeholder="Search action, parameters, or error..."
              className="pl-8"
              aria-label="Search audit logs"
            />
          </div>
          <Select
            value={actionFilter}
            onChange={(event) => setActionFilter(event.target.value)}
            aria-label="Filter by action"
            className="w-44"
          >
            {ACTION_FILTERS.map((opt) => (
              <option key={opt.value || "all"} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </Select>
          <Button type="submit" size="sm" variant="secondary">
            Search
          </Button>
        </form>

        {error ? <Alert variant="error">{error}</Alert> : null}

        {loading ? (
          <div className="grid gap-2">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </div>
        ) : records.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">
            No audit events match the current filter.
          </div>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="w-full border-collapse text-left text-sm">
              <thead className="border-b border-border bg-muted/40 text-xs text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 font-medium">Timestamp</th>
                  <th className="px-3 py-2 font-medium">Action</th>
                  <th className="px-3 py-2 font-medium">Parameters</th>
                  <th className="px-3 py-2 font-medium text-right">Result</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {records.map((rec, idx) => (
                  <tr key={`${rec.ts}-${rec.action}-${idx}`} className="hover:bg-muted/20">
                    <td className="whitespace-nowrap px-3 py-2.5 font-mono text-xs text-muted-foreground">
                      {formatTimestamp(rec.ts)}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5">
                      <Badge variant="indigo" className="font-mono">
                        {rec.action}
                      </Badge>
                    </td>
                    <td className="max-w-md px-3 py-2.5">
                      <div className="truncate font-mono text-xs text-foreground" title={formatParams(rec.params)}>
                        {formatParams(rec.params)}
                      </div>
                      {rec.error ? (
                        <p className="mt-0.5 truncate text-xs text-red-700 dark:text-red-400" title={rec.error}>
                          {rec.error}
                        </p>
                      ) : null}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right">
                      <Badge variant={resultVariant(rec.result)}>{rec.result}</Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </CardBody>
    </Card>
  );
}
