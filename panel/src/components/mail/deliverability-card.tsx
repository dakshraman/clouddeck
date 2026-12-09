"use client";

import { useEffect, useState } from "react";
import type {
  DeliverabilityCheckName,
  DeliverabilityCheckStatus,
  DeliverabilityReport,
} from "@/lib/types";
import { apiFetch, apiPost, isAbortError } from "@/components/api";
import { Alert } from "@/components/ui/alert";
import { Badge, type BadgeVariant } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { RefreshCw, ShieldAlert, ShieldCheck, Wrench } from "lucide-react";

interface DeliverabilityCardProps {
  domains: string[] | null;
  selectedDomain?: string | null;
  onRefresh?: () => void;
}

const CHECK_LABELS: Record<DeliverabilityCheckName, string> = {
  mx: "MX",
  spf: "SPF",
  dkim: "DKIM",
  dmarc: "DMARC",
  ptr: "PTR",
};

const STATUS_BADGE: Record<DeliverabilityCheckStatus, { variant: BadgeVariant; label: string }> = {
  pass: { variant: "green", label: "Pass" },
  warn: { variant: "amber", label: "Warn" },
  fail: { variant: "red", label: "Fail" },
};

function scoreBadgeVariant(score: number): BadgeVariant {
  if (score >= 80) return "green";
  if (score >= 50) return "amber";
  return "red";
}

export function DeliverabilityCard({
  domains,
  selectedDomain,
  onRefresh,
}: DeliverabilityCardProps) {
  const [domain, setDomain] = useState(selectedDomain ?? "");
  const [report, setReport] = useState<DeliverabilityReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [fixing, setFixing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    if (selectedDomain && domains?.includes(selectedDomain)) {
      setDomain(selectedDomain);
      return;
    }
    if (domains && domains.length > 0 && !domains.includes(domain)) {
      setDomain(domains[0]);
    } else if (!domains || domains.length === 0) {
      setDomain("");
    }
  }, [domains, selectedDomain, domain]);

  useEffect(() => {
    if (!domain) {
      setReport(null);
      setError(null);
      setLoading(false);
      return;
    }

    let active = true;
    const controller = new AbortController();
    setLoading(true);
    setError(null);

    apiFetch<DeliverabilityReport>(`/api/mail/deliverability/${encodeURIComponent(domain)}`, {
      signal: controller.signal,
    })
      .then((data) => {
        if (!active) return;
        setReport(data);
        setLoading(false);
      })
      .catch((err) => {
        if (!active || isAbortError(err)) return;
        setError(err instanceof Error ? err.message : "Failed to check deliverability");
        setLoading(false);
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [domain, reloadKey]);

  async function handleAutoFix() {
    if (!domain) return;
    setFixing(true);
    setError(null);
    setNotice(null);
    try {
      const updated = await apiPost<DeliverabilityReport>(
        `/api/mail/deliverability/${encodeURIComponent(domain)}/fix`,
        {},
      );
      setReport(updated);
      setNotice(`Auto-fixed missing PowerDNS records for ${domain}.`);
      onRefresh?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to auto-fix DNS records");
    } finally {
      setFixing(false);
    }
  }

  const hasFixableFailure = Boolean(
    report?.dnsManaged && report.checks.some((c) => c.status === "fail" && c.fixable),
  );

  return (
    <Card className="p-5">
      <CardHeader className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <CardTitle className="flex items-center gap-2">
            <ShieldCheck size={18} className="text-muted-foreground" aria-hidden="true" />
            Mail &amp; DNS Deliverability
          </CardTitle>
          <CardDescription>
            Verify live MX, SPF, DKIM, DMARC, and PTR records and auto-fix missing PowerDNS entries.
          </CardDescription>
        </div>

        {report ? (
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={scoreBadgeVariant(report.score)}>Score {report.score}/100</Badge>
            <Badge variant={report.dnsManaged ? "indigo" : "neutral"}>
              {report.dnsManaged ? "PowerDNS Managed" : "External DNS"}
            </Badge>
          </div>
        ) : null}
      </CardHeader>

      {!domains || domains.length === 0 ? (
        <p className="mt-4 text-sm text-muted-foreground">
          Add a domain first to run deliverability checks.
        </p>
      ) : (
        <div className="mt-4 space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="min-w-[220px] flex-1 max-w-xs">
              <Label htmlFor="deliverability-domain">Domain</Label>
              <Select
                id="deliverability-domain"
                value={domain}
                onChange={(e) => {
                  setNotice(null);
                  setDomain(e.target.value);
                }}
              >
                {domains.map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </Select>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                disabled={loading || fixing || !domain}
                onClick={() => {
                  setNotice(null);
                  setReloadKey((k) => k + 1);
                }}
              >
                <RefreshCw size={14} className={loading ? "animate-spin" : ""} aria-hidden="true" />
                Re-check
              </Button>

              {report?.dnsManaged ? (
                <Button
                  variant="primary"
                  size="sm"
                  loading={fixing}
                  disabled={loading || !hasFixableFailure}
                  onClick={() => void handleAutoFix()}
                >
                  <Wrench size={14} aria-hidden="true" />
                  Auto-Fix Missing Records
                </Button>
              ) : null}
            </div>
          </div>

          {error ? <Alert variant="error">{error}</Alert> : null}
          {notice ? <Alert variant="success">{notice}</Alert> : null}

          {loading ? (
            <div className="grid gap-2">
              <Skeleton className="h-14" />
              <Skeleton className="h-14" />
              <Skeleton className="h-14" />
            </div>
          ) : report ? (
            <div className="divide-y divide-border rounded-lg border border-border">
              {report.checks.map((chk) => {
                const badge = STATUS_BADGE[chk.status] ?? { variant: "neutral", label: chk.status };
                return (
                  <div
                    key={chk.name}
                    className="flex flex-col gap-1.5 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-semibold uppercase tracking-wide text-foreground">
                          {CHECK_LABELS[chk.name] ?? chk.name}
                        </span>
                        <Badge variant={badge.variant}>{badge.label}</Badge>
                        {chk.status === "fail" && !chk.fixable && chk.name === "ptr" ? (
                          <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                            <ShieldAlert size={12} aria-hidden="true" />
                            Set rDNS with your hosting provider
                          </span>
                        ) : null}
                      </div>
                      <p className="text-sm text-muted-foreground">{chk.detail}</p>
                      {chk.actual ? (
                        <p className="truncate font-mono text-xs text-muted-foreground" title={chk.actual}>
                          Actual: {chk.actual}
                        </p>
                      ) : chk.expected ? (
                        <p className="truncate font-mono text-xs text-muted-foreground" title={chk.expected}>
                          Expected: {chk.expected}
                        </p>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : null}
        </div>
      )}
    </Card>
  );
}
