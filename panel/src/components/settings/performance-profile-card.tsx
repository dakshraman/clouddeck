"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { apiFetch } from "@/components/api";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "@/components/ui/toaster";
import { Cpu, Gauge, RotateCcw, Save, SlidersHorizontal } from "lucide-react";

export type ProfileID = "eco" | "balanced" | "performance";
export type UIMotionMode = "minimal" | "standard" | "full";

export interface ProfileConfig {
  metricIntervalSec: number;
  refreshIntervalSec: number;
  serviceProbeSec: number;
  retentionHours: number;
  maxConcurrentJobs: number;
  uiMotion: UIMotionMode;
}

export interface ProfileOverrides {
  metricIntervalSec?: number;
  refreshIntervalSec?: number;
  serviceProbeSec?: number;
  retentionHours?: number;
  maxConcurrentJobs?: number;
  uiMotion?: UIMotionMode;
}

export interface HardwareSummary {
  cpuCores: number;
  totalRamMb: number;
  availRamMb?: number;
  platform?: string;
}

export interface ProfileState {
  activeProfile: ProfileID;
  recommendedProfile: ProfileID;
  effective: ProfileConfig;
  overrides: ProfileOverrides;
  hardware: HardwareSummary;
  presets?: Record<ProfileID, ProfileConfig>;
  retentionFloorHours: number;
  retentionNote?: string;
  updatedAt?: string;
}

interface OverrideDraft {
  metricIntervalSec: string;
  refreshIntervalSec: string;
  serviceProbeSec: string;
  retentionHours: string;
  maxConcurrentJobs: string;
  uiMotion: "" | UIMotionMode;
}

const DEFAULT_PRESETS: Record<ProfileID, ProfileConfig> = {
  eco: {
    metricIntervalSec: 30,
    refreshIntervalSec: 30,
    serviceProbeSec: 60,
    retentionHours: 24,
    maxConcurrentJobs: 1,
    uiMotion: "minimal",
  },
  balanced: {
    metricIntervalSec: 10,
    refreshIntervalSec: 10,
    serviceProbeSec: 30,
    retentionHours: 168,
    maxConcurrentJobs: 3,
    uiMotion: "standard",
  },
  performance: {
    metricIntervalSec: 5,
    refreshIntervalSec: 5,
    serviceProbeSec: 10,
    retentionHours: 720,
    maxConcurrentJobs: 5,
    uiMotion: "full",
  },
};

const PROFILE_META: Record<ProfileID, { label: string; summary: string }> = {
  eco: {
    label: "Eco",
    summary: "Low overhead for 512MB–1GB VPS nodes",
  },
  balanced: {
    label: "Balanced",
    summary: "Standard cadence for typical production nodes",
  },
  performance: {
    label: "Performance",
    summary: "High-frequency telemetry and concurrency",
  },
};

function toDraft(ov?: ProfileOverrides): OverrideDraft {
  return {
    metricIntervalSec: ov?.metricIntervalSec != null ? String(ov.metricIntervalSec) : "",
    refreshIntervalSec: ov?.refreshIntervalSec != null ? String(ov.refreshIntervalSec) : "",
    serviceProbeSec: ov?.serviceProbeSec != null ? String(ov.serviceProbeSec) : "",
    retentionHours: ov?.retentionHours != null ? String(ov.retentionHours) : "",
    maxConcurrentJobs: ov?.maxConcurrentJobs != null ? String(ov.maxConcurrentJobs) : "",
    uiMotion: ov?.uiMotion ?? "",
  };
}

function parseOptionalInt(raw: string): number | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const parsed = Number.parseInt(trimmed, 10);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function formatRetention(hours: number): string {
  if (hours % 24 === 0 && hours >= 24) {
    const days = hours / 24;
    return `${days}d`;
  }
  return `${hours}h`;
}

export function PerformanceProfileCard() {
  const [state, setState] = useState<ProfileState | null>(null);
  const [selectedProfile, setSelectedProfile] = useState<ProfileID>("balanced");
  const [draft, setDraft] = useState<OverrideDraft>(toDraft());
  const [showOverrides, setShowOverrides] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const applyState = useCallback((data: ProfileState) => {
    setState(data);
    setSelectedProfile(data.activeProfile);
    setDraft(toDraft(data.overrides));
    const hasOverrides = Boolean(
      data.overrides &&
        (data.overrides.metricIntervalSec != null ||
          data.overrides.refreshIntervalSec != null ||
          data.overrides.serviceProbeSec != null ||
          data.overrides.retentionHours != null ||
          data.overrides.maxConcurrentJobs != null ||
          data.overrides.uiMotion != null),
    );
    if (hasOverrides) {
      setShowOverrides(true);
    }
  }, []);

  const loadProfile = useCallback(async () => {
    setError(null);
    try {
      const data = await apiFetch<ProfileState>("/api/profiles");
      applyState(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load performance profile");
    } finally {
      setLoading(false);
    }
  }, [applyState]);

  useEffect(() => {
    void loadProfile();
  }, [loadProfile]);

  async function handleSave(e?: FormEvent) {
    if (e) e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const overrides: ProfileOverrides = {};
      const metric = parseOptionalInt(draft.metricIntervalSec);
      const refresh = parseOptionalInt(draft.refreshIntervalSec);
      const probe = parseOptionalInt(draft.serviceProbeSec);
      const retention = parseOptionalInt(draft.retentionHours);
      const jobs = parseOptionalInt(draft.maxConcurrentJobs);
      if (metric !== undefined) overrides.metricIntervalSec = metric;
      if (refresh !== undefined) overrides.refreshIntervalSec = refresh;
      if (probe !== undefined) overrides.serviceProbeSec = probe;
      if (retention !== undefined) overrides.retentionHours = retention;
      if (jobs !== undefined) overrides.maxConcurrentJobs = jobs;
      if (draft.uiMotion) overrides.uiMotion = draft.uiMotion;

      const updated = await apiFetch<ProfileState>("/api/profiles", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          activeProfile: selectedProfile,
          overrides,
          clearOverrides: Object.keys(overrides).length === 0,
        }),
      });
      applyState(updated);
      toast.success(`Performance profile set to ${PROFILE_META[updated.activeProfile].label}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to save performance profile";
      setError(msg);
      toast.error(msg);
    } finally {
      setSaving(false);
    }
  }

  async function handleReset() {
    setResetting(true);
    setError(null);
    try {
      const updated = await apiFetch<ProfileState>("/api/profiles", {
        method: "POST",
      });
      applyState(updated);
      toast.success(`Reset to recommended ${PROFILE_META[updated.activeProfile].label} profile`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to reset performance profile";
      setError(msg);
      toast.error(msg);
    } finally {
      setResetting(false);
    }
  }

  const presets = state?.presets ?? DEFAULT_PRESETS;
  const activePreset = presets[selectedProfile] ?? DEFAULT_PRESETS[selectedProfile];

  if (loading) {
    return (
      <Card>
        <CardHeader>
          <div className="space-y-1.5">
            <Skeleton className="h-4 w-48" />
            <Skeleton className="h-3 w-72" />
          </div>
        </CardHeader>
        <CardBody className="space-y-3">
          <div className="grid gap-3 md:grid-cols-3">
            <Skeleton className="h-28 w-full" />
            <Skeleton className="h-28 w-full" />
            <Skeleton className="h-28 w-full" />
          </div>
        </CardBody>
      </Card>
    );
  }

  return (
    <Card>
      <form onSubmit={handleSave}>
        <CardHeader>
          <div>
            <CardTitle className="flex items-center gap-2">
              <Gauge className="h-4 w-4 text-brand" />
              Performance Profile &amp; Job Concurrency
            </CardTitle>
            <CardDescription>
              Tune telemetry collection, dashboard refresh cadence, history retention, and background job concurrency.
            </CardDescription>
          </div>
          {state?.hardware ? (
            <Badge variant="neutral" className="shrink-0">
              <Cpu className="h-3 w-3" />
              {state.hardware.cpuCores} vCPU · {state.hardware.totalRamMb} MB RAM
            </Badge>
          ) : null}
        </CardHeader>

        <CardBody className="space-y-4">
          {error ? <Alert variant="error">{error}</Alert> : null}
          {state?.retentionNote ? <Alert variant="info">{state.retentionNote}</Alert> : null}

          <div className="grid gap-3 md:grid-cols-3">
            {(["eco", "balanced", "performance"] as ProfileID[]).map((id) => {
              const preset = presets[id] ?? DEFAULT_PRESETS[id];
              const isSelected = selectedProfile === id;
              const isRecommended = state?.recommendedProfile === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setSelectedProfile(id)}
                  aria-pressed={isSelected}
                  className={`flex flex-col justify-between rounded-lg border p-3.5 text-left transition-colors ${
                    isSelected
                      ? "border-brand bg-brand/5 ring-1 ring-brand/40"
                      : "border-border bg-background hover:bg-muted/40"
                  }`}
                >
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-medium text-foreground">{PROFILE_META[id].label}</span>
                      {isRecommended ? <Badge variant="indigo">Recommended</Badge> : null}
                    </div>
                    <p className="text-xs text-muted-foreground">{PROFILE_META[id].summary}</p>
                  </div>
                  <div className="mt-3 grid grid-cols-2 gap-x-2 gap-y-1 border-t border-border/60 pt-2.5 text-[11px] text-muted-foreground">
                    <span>Metrics: {preset.metricIntervalSec}s</span>
                    <span>Refresh: {preset.refreshIntervalSec}s</span>
                    <span>Probes: {preset.serviceProbeSec}s</span>
                    <span>Retention: {formatRetention(preset.retentionHours)}</span>
                    <span>Jobs: {preset.maxConcurrentJobs} max</span>
                    <span className="capitalize">Motion: {preset.uiMotion}</span>
                  </div>
                </button>
              );
            })}
          </div>

          <div className="flex items-center justify-between border-t border-border/70 pt-3">
            <button
              type="button"
              onClick={() => setShowOverrides((v) => !v)}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              {showOverrides ? "Hide custom overrides" : "Customize individual overrides"}
            </button>
            {state ? (
              <span className="text-xs text-muted-foreground">
                Effective: {state.effective.metricIntervalSec}s metrics · {state.effective.maxConcurrentJobs} jobs ·{" "}
                {formatRetention(state.effective.retentionHours)} retention
              </span>
            ) : null}
          </div>

          {showOverrides ? (
            <div className="grid gap-3 rounded-lg border border-border bg-muted/20 p-3.5 sm:grid-cols-2 lg:grid-cols-3">
              <div className="space-y-1">
                <Label htmlFor="pp-metric-interval">Metric interval (sec)</Label>
                <Input
                  id="pp-metric-interval"
                  type="number"
                  min={1}
                  max={3600}
                  placeholder={String(activePreset.metricIntervalSec)}
                  value={draft.metricIntervalSec}
                  onChange={(e) => setDraft((d) => ({ ...d, metricIntervalSec: e.target.value }))}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="pp-refresh-interval">Dashboard refresh (sec)</Label>
                <Input
                  id="pp-refresh-interval"
                  type="number"
                  min={1}
                  max={3600}
                  placeholder={String(activePreset.refreshIntervalSec)}
                  value={draft.refreshIntervalSec}
                  onChange={(e) => setDraft((d) => ({ ...d, refreshIntervalSec: e.target.value }))}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="pp-service-probe">Service probe (sec)</Label>
                <Input
                  id="pp-service-probe"
                  type="number"
                  min={5}
                  max={3600}
                  placeholder={String(activePreset.serviceProbeSec)}
                  value={draft.serviceProbeSec}
                  onChange={(e) => setDraft((d) => ({ ...d, serviceProbeSec: e.target.value }))}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="pp-retention-hours">History retention (hours)</Label>
                <Input
                  id="pp-retention-hours"
                  type="number"
                  min={1}
                  max={8760}
                  placeholder={String(activePreset.retentionHours)}
                  value={draft.retentionHours}
                  onChange={(e) => setDraft((d) => ({ ...d, retentionHours: e.target.value }))}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="pp-max-jobs">Max concurrent jobs</Label>
                <Input
                  id="pp-max-jobs"
                  type="number"
                  min={1}
                  max={32}
                  placeholder={String(activePreset.maxConcurrentJobs)}
                  value={draft.maxConcurrentJobs}
                  onChange={(e) => setDraft((d) => ({ ...d, maxConcurrentJobs: e.target.value }))}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="pp-ui-motion">UI motion</Label>
                <select
                  id="pp-ui-motion"
                  value={draft.uiMotion}
                  onChange={(e) => setDraft((d) => ({ ...d, uiMotion: e.target.value as "" | UIMotionMode }))}
                  className="h-9 w-full rounded-md border border-border bg-background px-2.5 text-sm text-foreground"
                >
                  <option value="">Preset default ({activePreset.uiMotion})</option>
                  <option value="minimal">Minimal</option>
                  <option value="standard">Standard</option>
                  <option value="full">Full</option>
                </select>
              </div>
            </div>
          ) : null}
        </CardBody>

        <CardFooter className="justify-between">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={saving || resetting}
            onClick={() => void handleReset()}
          >
            <RotateCcw className="h-3.5 w-3.5" />
            {resetting ? "Resetting..." : "Reset to Recommended"}
          </Button>
          <Button type="submit" size="sm" disabled={saving || resetting}>
            <Save className="h-3.5 w-3.5" />
            {saving ? "Saving..." : "Save Profile"}
          </Button>
        </CardFooter>
      </form>
    </Card>
  );
}
