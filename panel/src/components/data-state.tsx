"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Clock, Inbox, RefreshCw, WifiOff, type LucideIcon } from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/components/ui/cn";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { EmptyState } from "@/components/empty-state";
import { isAbortError } from "@/components/api";

export type TimestampInput = Date | number | string | null | undefined;

function toDate(value: TimestampInput): Date | null {
  if (value == null) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function formatRelativeAge(value: TimestampInput): string | null {
  const date = toDate(value);
  if (!date) return null;
  const diffSec = Math.max(0, Math.floor((Date.now() - date.getTime()) / 1000));
  if (diffSec < 10) return "just now";
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  return `${diffDays}d ago`;
}

export function extractErrorMessage(error: unknown, fallback = "Unable to load data."): string {
  if (typeof error === "string" && error.trim().length > 0) return error;
  if (error instanceof Error && error.message.trim().length > 0) return error.message;
  return fallback;
}

/**
 * Tracks browser online/offline state with an SSR-safe initial value of `true`.
 */
export function useOnlineStatus(): boolean {
  const [online, setOnline] = useState(true);

  useEffect(() => {
    if (typeof window === "undefined") return;
    setOnline(window.navigator.onLine);
    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  return online;
}

export interface StaleBadgeProps {
  stale?: boolean;
  lastUpdated?: TimestampInput;
  label?: string;
  showFresh?: boolean;
  className?: string;
}

export function StaleBadge({
  stale = true,
  lastUpdated,
  label,
  showFresh = false,
  className,
}: StaleBadgeProps) {
  if (!stale && !showFresh) return null;

  const date = toDate(lastUpdated);
  const age = formatRelativeAge(date);
  const text = label ?? (stale ? (age ? `Stale · ${age}` : "Stale") : age ? `Updated ${age}` : "Live");

  return (
    <Badge
      variant={stale ? "amber" : "neutral"}
      className={cn("shrink-0", className)}
      title={date ? `Last updated ${date.toLocaleString()}` : undefined}
    >
      <Clock size={11} aria-hidden="true" />
      <span>{text}</span>
    </Badge>
  );
}

export interface OfflineNoticeProps {
  offline?: boolean;
  title?: string;
  message?: string;
  lastUpdated?: TimestampInput;
  onRetry?: () => void;
  retrying?: boolean;
  className?: string;
}

export function OfflineNotice({
  offline = true,
  title = "You are offline",
  message = "Showing last available data. Updates will resume once connectivity returns.",
  lastUpdated,
  onRetry,
  retrying = false,
  className,
}: OfflineNoticeProps) {
  if (!offline) return null;

  const age = formatRelativeAge(lastUpdated);

  return (
    <Alert variant="warning" className={cn("items-center", className)}>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-start gap-2">
          <WifiOff size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
          <div className="min-w-0">
            <p className="font-medium leading-5">{title}</p>
            <p className="text-xs opacity-90">
              {message}
              {age ? ` Last updated ${age}.` : ""}
            </p>
          </div>
        </div>
        {onRetry ? (
          <Button
            variant="outline"
            size="sm"
            onClick={onRetry}
            loading={retrying}
            className="shrink-0 self-start sm:self-center"
          >
            <RefreshCw size={13} aria-hidden="true" />
            Retry
          </Button>
        ) : null}
      </div>
    </Alert>
  );
}

export interface DataLoadingStateProps {
  label?: string;
  variant?: "skeleton" | "spinner";
  rows?: number;
  className?: string;
}

export function DataLoadingState({
  label = "Loading data...",
  variant = "skeleton",
  rows = 3,
  className,
}: DataLoadingStateProps) {
  if (variant === "spinner") {
    return (
      <div
        role="status"
        aria-live="polite"
        className={cn(
          "flex flex-col items-center justify-center gap-2.5 rounded-xl border border-border bg-card/50 px-6 py-10 text-sm text-muted-foreground",
          className,
        )}
      >
        <Spinner size={20} />
        <span>{label}</span>
      </div>
    );
  }

  return (
    <div
      role="status"
      aria-live="polite"
      aria-busy="true"
      className={cn("space-y-3 rounded-xl border border-border bg-card/50 p-5", className)}
    >
      <span className="sr-only">{label}</span>
      {Array.from({ length: Math.max(1, rows) }).map((_, idx) => (
        <Skeleton
          key={idx}
          className={cn("h-4", idx === 0 ? "w-2/5" : idx === rows - 1 ? "w-3/4" : "w-full")}
        />
      ))}
    </div>
  );
}

export interface DataErrorStateProps {
  error: unknown;
  title?: string;
  onRetry?: () => void;
  retrying?: boolean;
  compact?: boolean;
  className?: string;
}

export function DataErrorState({
  error,
  title = "Could not load data",
  onRetry,
  retrying = false,
  compact = false,
  className,
}: DataErrorStateProps) {
  if (isAbortError(error)) return null;

  const message = extractErrorMessage(error);

  return (
    <Alert variant="error" className={className}>
      <div
        className={cn(
          "flex flex-col gap-2",
          compact ? "sm:flex-row sm:items-center sm:justify-between" : "gap-3",
        )}
      >
        <div className="min-w-0">
          <p className="font-medium leading-5">{title}</p>
          <p className="mt-0.5 text-xs opacity-90 break-words">{message}</p>
        </div>
        {onRetry ? (
          <Button
            variant="outline"
            size="sm"
            onClick={onRetry}
            loading={retrying}
            className="shrink-0 self-start"
          >
            <RefreshCw size={13} aria-hidden="true" />
            Try again
          </Button>
        ) : null}
      </div>
    </Alert>
  );
}

export interface DataStateProps<T = unknown> {
  data?: T;
  loading?: boolean;
  error?: unknown;
  empty?: boolean;
  offline?: boolean;
  stale?: boolean;
  lastUpdated?: TimestampInput;
  onRetry?: () => void;
  retrying?: boolean;
  loadingFallback?: ReactNode;
  loadingLabel?: string;
  loadingVariant?: "skeleton" | "spinner";
  skeletonRows?: number;
  errorTitle?: string;
  emptyFallback?: ReactNode;
  emptyIcon?: LucideIcon;
  emptyTitle?: string;
  emptyDescription?: string;
  emptyAction?: ReactNode;
  showStaleBadge?: boolean;
  className?: string;
  children: ReactNode | ((data: NonNullable<T>) => ReactNode);
}

function isDataEmpty<T>(data: T | undefined): boolean {
  if (data === undefined || data === null) return true;
  if (Array.isArray(data)) return data.length === 0;
  return false;
}

export function DataState<T = unknown>({
  data,
  loading = false,
  error,
  empty,
  offline = false,
  stale = false,
  lastUpdated,
  onRetry,
  retrying = false,
  loadingFallback,
  loadingLabel,
  loadingVariant,
  skeletonRows,
  errorTitle,
  emptyFallback,
  emptyIcon = Inbox,
  emptyTitle = "No items found",
  emptyDescription,
  emptyAction,
  showStaleBadge = false,
  className,
  children,
}: DataStateProps<T>) {
  const inferredEmpty = empty ?? (data !== undefined ? isDataEmpty(data) : false);
  const hasData = data !== undefined ? !isDataEmpty(data) : !inferredEmpty;
  const visibleError = error && !isAbortError(error) ? error : null;

  if (loading && !hasData) {
    return (
      <div className={className}>
        {offline ? (
          <OfflineNotice
            offline
            lastUpdated={lastUpdated}
            onRetry={onRetry}
            retrying={retrying}
            className="mb-3"
          />
        ) : null}
        {loadingFallback ?? (
          <DataLoadingState
            label={loadingLabel}
            variant={loadingVariant}
            rows={skeletonRows}
          />
        )}
      </div>
    );
  }

  if (visibleError && !hasData) {
    return (
      <div className={cn("space-y-3", className)}>
        {offline ? (
          <OfflineNotice
            offline
            lastUpdated={lastUpdated}
            onRetry={onRetry}
            retrying={retrying}
          />
        ) : null}
        <DataErrorState
          error={visibleError}
          title={errorTitle}
          onRetry={onRetry}
          retrying={retrying}
        />
      </div>
    );
  }

  if (inferredEmpty && !loading) {
    return (
      <div className={cn("space-y-3", className)}>
        {offline ? (
          <OfflineNotice
            offline
            lastUpdated={lastUpdated}
            onRetry={onRetry}
            retrying={retrying}
          />
        ) : null}
        {emptyFallback ?? (
          <EmptyState
            icon={emptyIcon}
            title={emptyTitle}
            description={emptyDescription}
            action={emptyAction}
          />
        )}
      </div>
    );
  }

  const content =
    typeof children === "function" ? children(data as NonNullable<T>) : children;

  return (
    <div className={cn("space-y-3", className)}>
      {offline ? (
        <OfflineNotice
          offline
          lastUpdated={lastUpdated}
          onRetry={onRetry}
          retrying={retrying}
        />
      ) : null}
      {visibleError ? (
        <DataErrorState
          compact
          error={visibleError}
          title={errorTitle}
          onRetry={onRetry}
          retrying={retrying}
        />
      ) : null}
      {stale || showStaleBadge ? (
        <div className="flex items-center justify-end gap-2">
          <StaleBadge
            stale={stale}
            lastUpdated={lastUpdated}
            showFresh={showStaleBadge}
          />
        </div>
      ) : null}
      {content}
    </div>
  );
}
