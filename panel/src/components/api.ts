import type { ApiErrorBody, Task } from "@/lib/types";

export class HttpError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "HttpError";
    this.status = status;
  }
}

export const ApiError = HttpError;
export type ApiError = HttpError;

export function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

function createAbortError(): DOMException {
  return new DOMException("Aborted", "AbortError");
}

interface InFlightGetEntry<T = unknown> {
  epoch: number;
  promise: Promise<T>;
  controller: AbortController;
  waiters: number;
}

const inFlightGets = new Map<string, InFlightGetEntry>();
const clearCacheListeners = new Set<() => void>();
let cacheEpoch = 0;

function hasCustomHeaders(headers: HeadersInit | undefined): boolean {
  if (!headers) return false;
  if (headers instanceof Headers) {
    return !headers.entries().next().done;
  }
  if (Array.isArray(headers)) {
    return headers.length > 0;
  }
  return Object.keys(headers).length > 0;
}

/**
 * Invalidate in-flight GET deduplication entries.
 * When `urlOrPrefix` is omitted, all in-flight entries are invalidated and the
 * cache epoch advances so stale pre-invalidation responses are never shared.
 */
export function invalidateApiCache(urlOrPrefix?: string): void {
  cacheEpoch += 1;
  if (!urlOrPrefix) {
    inFlightGets.clear();
    return;
  }
  const keyPrefix = `GET:${urlOrPrefix}`;
  for (const key of inFlightGets.keys()) {
    if (key.startsWith(keyPrefix)) {
      inFlightGets.delete(key);
    }
  }
}

/**
 * Register a callback invoked whenever `clearClientCaches()` runs (e.g. on
 * logout or fleet node switch). Returns an unsubscribe function.
 */
export function onClearClientCaches(listener: () => void): () => void {
  clearCacheListeners.add(listener);
  return () => {
    clearCacheListeners.delete(listener);
  };
}

/**
 * Clear all client-side API caches and notify listeners (logout / node switch).
 */
export function clearClientCaches(): void {
  for (const entry of inFlightGets.values()) {
    entry.controller.abort();
  }
  invalidateApiCache();
  for (const listener of clearCacheListeners) {
    try {
      listener();
    } catch {
      // Ignore listener errors during cache teardown.
    }
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("clouddeck:clear-caches"));
  }
}

export async function readError(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as ApiErrorBody;
    const message = body?.error?.message;
    if (typeof message === "string" && message.length > 0) return message;
  } catch {
    // Non-JSON error body.
  }
  if (res.status === 401) return "Your session has expired. Please sign in again.";
  if (res.status >= 500) return "The panel could not reach the CloudDeck agent.";
  return `Request failed (HTTP ${res.status}).`;
}

async function performFetch<T>(input: string, init?: RequestInit): Promise<T> {
  const res = await fetch(input, { cache: "no-store", ...init });
  if (!res.ok) {
    throw new HttpError(await readError(res), res.status);
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

function awaitWithSignal<T>(
  key: string,
  entry: InFlightGetEntry<T>,
  signal?: AbortSignal,
): Promise<T> {
  if (signal?.aborted) {
    return Promise.reject(createAbortError());
  }

  entry.waiters += 1;

  if (!signal) {
    return entry.promise.finally(() => {
      entry.waiters = Math.max(0, entry.waiters - 1);
    });
  }

  return new Promise<T>((resolve, reject) => {
    let settled = false;

    function cleanup() {
      signal?.removeEventListener("abort", onAbort);
      entry.waiters = Math.max(0, entry.waiters - 1);
    }

    function onAbort() {
      if (settled) return;
      settled = true;
      cleanup();
      if (entry.waiters === 0) {
        if (inFlightGets.get(key) === entry) {
          inFlightGets.delete(key);
        }
        entry.controller.abort();
      }
      reject(createAbortError());
    }

    signal.addEventListener("abort", onAbort, { once: true });

    entry.promise.then(
      (value) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(value);
      },
      (err) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err);
      },
    );
  });
}

export async function apiFetch<T>(input: string, init?: RequestInit): Promise<T> {
  const method = (init?.method ?? "GET").toUpperCase();
  const isDedupEligible = method === "GET" && !init?.body && !hasCustomHeaders(init?.headers);

  if (!isDedupEligible) {
    if (init?.signal?.aborted) {
      throw createAbortError();
    }
    try {
      return await performFetch<T>(input, init);
    } finally {
      if (method !== "GET" && method !== "HEAD") {
        invalidateApiCache();
      }
    }
  }

  if (init?.signal?.aborted) {
    throw createAbortError();
  }

  const key = `GET:${input}`;
  let entry = inFlightGets.get(key) as InFlightGetEntry<T> | undefined;

  if (!entry || entry.epoch !== cacheEpoch) {
    const controller = new AbortController();
    const epoch = cacheEpoch;
    const promise = performFetch<T>(input, {
      ...init,
      method: "GET",
      signal: controller.signal,
    }).finally(() => {
      if (inFlightGets.get(key) === created) {
        inFlightGets.delete(key);
      }
    });
    // Prevent unhandled rejection if all callers abort before settlement.
    promise.catch(() => {});

    const created: InFlightGetEntry<T> = {
      epoch,
      promise,
      controller,
      waiters: 0,
    };
    inFlightGets.set(key, created);
    entry = created;
  }

  return awaitWithSignal(key, entry, init?.signal ?? undefined);
}

export async function apiPost<T>(input: string, body: unknown, init?: RequestInit): Promise<T> {
  return apiFetch<T>(input, {
    ...init,
    method: "POST",
    headers: { "Content-Type": "application/json", ...init?.headers },
    body: JSON.stringify(body),
  });
}

export async function apiPut<T>(input: string, body: unknown, init?: RequestInit): Promise<T> {
  return apiFetch<T>(input, {
    ...init,
    method: "PUT",
    headers: { "Content-Type": "application/json", ...init?.headers },
    body: JSON.stringify(body),
  });
}

export async function apiPatch<T>(input: string, body: unknown, init?: RequestInit): Promise<T> {
  return apiFetch<T>(input, {
    ...init,
    method: "PATCH",
    headers: { "Content-Type": "application/json", ...init?.headers },
    body: JSON.stringify(body),
  });
}

export async function apiDelete<T>(input: string, init?: RequestInit): Promise<T> {
  return apiFetch<T>(input, { ...init, method: "DELETE" });
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    function onAbort() {
      clearTimeout(timer);
      reject(new DOMException("Aborted", "AbortError"));
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    if (signal?.aborted) {
      onAbort();
      return;
    }
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export async function waitForTask(taskId: string, signal?: AbortSignal, intervalMs = 1000): Promise<Task> {
  for (;;) {
    const task = await apiFetch<Task>(`/api/tasks/${encodeURIComponent(taskId)}`, { signal });
    if (task.status === "succeeded" || task.status === "failed") return task;
    await sleep(intervalMs, signal);
  }
}
