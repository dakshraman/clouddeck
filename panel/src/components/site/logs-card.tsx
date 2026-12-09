"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SiteLogsResponse } from "@/lib/types";
import { apiFetch } from "@/components/api";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { AiLogInvestigatorModal } from "@/components/site/ai-log-investigator-modal";
import { Pause, Radio, RefreshCw, ScrollText, Search, Sparkles } from "lucide-react";

const SOURCE_OPTIONS = [
  { value: "nginx-error", label: "Nginx Error" },
  { value: "nginx-access", label: "Nginx Access" },
  { value: "php-fpm", label: "PHP-FPM" },
  { value: "app", label: "App" },
] as const;

const LINE_OPTIONS = [200, 500, 1000] as const;
const MAX_LIVE_LINES = 500;

type LogSource = (typeof SOURCE_OPTIONS)[number]["value"];
type LogLines = (typeof LINE_OPTIONS)[number];

export function LogsCard({ domain }: { domain: string }) {
  const [source, setSource] = useState<LogSource>("nginx-access");
  const [lines, setLines] = useState<LogLines>(200);
  const [data, setData] = useState<SiteLogsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [investigateOpen, setInvestigateOpen] = useState(false);

  const [liveTail, setLiveTail] = useState(false);
  const [liveConnected, setLiveConnected] = useState(false);
  const [liveLines, setLiveLines] = useState<string[]>([]);
  const [liveError, setLiveError] = useState<string | null>(null);
  const [keyword, setKeyword] = useState("");
  const preRef = useRef<HTMLPreElement | null>(null);

  const staticKind = source === "nginx-error" ? "error" : "access";

  const load = useCallback(async () => {
    if (source === "php-fpm" || source === "app") {
      setData({ domain, kind: staticKind, lines: [] });
      setLoading(false);
      return;
    }
    setLoading(true);
    setLoadError(null);
    try {
      const query = new URLSearchParams({ kind: staticKind, lines: String(lines) });
      const response = await apiFetch<SiteLogsResponse>(
        `/api/sites/${encodeURIComponent(domain)}/logs?${query.toString()}`,
      );
      setData(response);
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "Failed to load logs");
    } finally {
      setLoading(false);
    }
  }, [domain, source, staticKind, lines]);

  useEffect(() => {
    if (!liveTail) {
      void load();
    }
  }, [load, liveTail]);

  useEffect(() => {
    if (!liveTail) {
      setLiveConnected(false);
      setLiveError(null);
      return;
    }

    setLiveLines([]);
    setLiveError(null);
    setLiveConnected(false);

    const url = `/api/sites/${encodeURIComponent(domain)}/logs/stream?source=${encodeURIComponent(source)}`;
    const es = new EventSource(url);

    es.onopen = () => {
      setLiveConnected(true);
      setLiveError(null);
    };

    es.onmessage = (event) => {
      if (typeof event.data !== "string" || event.data === "") return;
      setLiveConnected(true);
      setLiveLines((prev) => {
        const next = [...prev, event.data];
        return next.length > MAX_LIVE_LINES ? next.slice(next.length - MAX_LIVE_LINES) : next;
      });
    };

    es.onerror = () => {
      setLiveConnected(false);
      setLiveError("Live stream disconnected. Reconnecting...");
    };

    return () => {
      es.close();
      setLiveConnected(false);
    };
  }, [domain, source, liveTail]);

  useEffect(() => {
    if (liveTail && preRef.current) {
      preRef.current.scrollTop = preRef.current.scrollHeight;
    }
  }, [liveLines, liveTail]);

  const displayedLines = useMemo(() => {
    const raw = liveTail ? liveLines : (data?.lines ?? []);
    const q = keyword.trim().toLowerCase();
    if (!q) return raw;
    return raw.filter((line) => line.toLowerCase().includes(q));
  }, [liveTail, liveLines, data, keyword]);

  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle className="flex items-center gap-2">
            Logs
            {liveTail && (
              <Badge variant={liveConnected ? "green" : "amber"} className="text-xs gap-1">
                <Radio size={11} className={liveConnected ? "animate-pulse" : ""} />
                {liveConnected ? "Live" : "Connecting"}
              </Badge>
            )}
          </CardTitle>
          <CardDescription>
            Tail and live-stream logs for <span className="font-mono">{domain}</span> ({source}).
          </CardDescription>
        </div>
        <ScrollText size={16} className="mt-0.5 shrink-0 text-muted-foreground" aria-hidden="true" />
      </CardHeader>
      <CardBody className="grid gap-4">
        <div className="flex flex-wrap items-end gap-3">
          <div className="grid gap-1.5">
            <Label htmlFor="log-source">Source</Label>
            <div className="w-40">
              <Select
                id="log-source"
                value={source}
                onChange={(event) => setSource(event.target.value as LogSource)}
                disabled={!liveTail && loading}
              >
                {SOURCE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </Select>
            </div>
          </div>

          {!liveTail && (
            <div className="grid gap-1.5">
              <Label htmlFor="log-lines">Lines</Label>
              <div className="w-28">
                <Select
                  id="log-lines"
                  value={String(lines)}
                  onChange={(event) => setLines(Number(event.target.value) as LogLines)}
                  disabled={loading}
                >
                  {LINE_OPTIONS.map((option) => (
                    <option key={option} value={option}>
                      {option}
                    </option>
                  ))}
                </Select>
              </div>
            </div>
          )}

          <div className="grid gap-1.5 flex-1 min-w-[180px] max-w-xs">
            <Label htmlFor="log-keyword">Filter</Label>
            <div className="relative">
              <Search
                size={14}
                className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <Input
                id="log-keyword"
                type="text"
                value={keyword}
                onChange={(event) => setKeyword(event.target.value)}
                placeholder="Filter by keyword..."
                className="pl-8"
              />
            </div>
          </div>

          <Button
            variant={liveTail ? "primary" : "secondary"}
            onClick={() => setLiveTail((prev) => !prev)}
            className="gap-1.5"
          >
            {liveTail ? (
              <>
                <Pause size={14} aria-hidden="true" />
                Stop Live Tail
              </>
            ) : (
              <>
                <Radio size={14} aria-hidden="true" />
                Live Tail
              </>
            )}
          </Button>

          {!liveTail && (
            <Button variant="secondary" onClick={() => void load()} loading={loading}>
              <RefreshCw size={14} aria-hidden="true" />
              Refresh
            </Button>
          )}

          <Button
            variant="primary"
            onClick={() => setInvestigateOpen(true)}
            className="gap-1.5"
          >
            <Sparkles size={14} className="text-brand-foreground" />
            Diagnose with AI
          </Button>

          {(liveTail || (data !== null && !loading)) && (
            <span className="pb-2 text-xs text-muted-foreground">
              {displayedLines.length.toLocaleString()} {displayedLines.length === 1 ? "line" : "lines"}
            </span>
          )}
        </div>

        {liveError && liveTail && (
          <Alert variant="info">
            <span>{liveError}</span>
          </Alert>
        )}

        {!liveTail && loadError ? (
          <Alert variant="error">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span>{loadError}</span>
              <Button variant="secondary" size="sm" onClick={() => void load()}>
                Retry
              </Button>
            </div>
          </Alert>
        ) : !liveTail && (loading || data === null) ? (
          <Skeleton className="h-64" />
        ) : displayedLines.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {liveTail
              ? "Waiting for live log entries..."
              : source === "php-fpm" || source === "app"
              ? `Enable Live Tail to stream ${source} logs.`
              : "No log entries"}
          </p>
        ) : (
          <pre
            ref={preRef}
            className="max-h-96 overflow-auto whitespace-pre-wrap break-all rounded-lg border border-border bg-background/60 p-4 font-mono text-xs leading-5 text-foreground/80"
          >
            {displayedLines.join("\n")}
          </pre>
        )}

        <AiLogInvestigatorModal
          domain={domain}
          open={investigateOpen}
          onOpenChange={setInvestigateOpen}
        />
      </CardBody>
    </Card>
  );
}
