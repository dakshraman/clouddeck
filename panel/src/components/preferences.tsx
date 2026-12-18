"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { MotionConfig } from "motion/react";
import { DEFAULT_THEME, isThemeId, type ThemeId } from "@/lib/themes";

const MOTION_STORAGE_KEY = "clouddeck.reduce-motion";
const THEME_STORAGE_KEY = "clouddeck.theme";
const PREFS_STORAGE_PREFIX = "clouddeck.prefs.v1";

interface ScopedPreferences {
  theme: ThemeId;
  reduceMotion: boolean;
  hiddenWidgets: string[];
  savedFilters: Record<string, string>;
}

export interface PreferencesValue {
  theme: ThemeId;
  setTheme: (value: ThemeId) => void;
  reduceMotion: boolean;
  setReduceMotion: (value: boolean) => void;
  hiddenWidgets: string[];
  isWidgetHidden: (widgetId: string) => boolean;
  toggleWidget: (widgetId: string) => void;
  setWidgetHidden: (widgetId: string, hidden: boolean) => void;
  setHiddenWidgets: (widgetIds: string[]) => void;
  savedFilters: Record<string, string>;
  getSavedFilter: (key: string, fallback?: string) => string;
  setSavedFilter: (key: string, value: string) => void;
  clearSavedFilter: (key: string) => void;
  resetPreferences: () => void;
  scopeKey: string;
}

export interface PreferencesProviderProps {
  children: ReactNode;
  username?: string | null;
  nodeId?: string | null;
}

const PreferencesContext = createContext<PreferencesValue | null>(null);

function buildScopeKey(username?: string | null, nodeId?: string | null): string {
  const userPart = encodeURIComponent((username ?? "").trim() || "anonymous");
  const nodePart = encodeURIComponent((nodeId ?? "").trim() || "primary");
  return `${PREFS_STORAGE_PREFIX}:${userPart}:${nodePart}`;
}

function applyThemeToDocument(theme: ThemeId) {
  if (typeof document === "undefined") return;
  document.documentElement.dataset.theme = theme;
  if (theme === "daylight") {
    document.documentElement.classList.remove("dark");
  } else {
    document.documentElement.classList.add("dark");
  }
}

function applyMotionToDocument(reduceMotion: boolean) {
  if (typeof document === "undefined") return;
  document.documentElement.dataset.reduceMotion = reduceMotion ? "true" : "false";
}

function readLegacyTheme(): ThemeId {
  try {
    let storedTheme = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (storedTheme === "clouddeck") {
      storedTheme = "daylight";
      window.localStorage.setItem(THEME_STORAGE_KEY, "daylight");
    }
    if (isThemeId(storedTheme)) {
      return storedTheme;
    }
  } catch {
    // Storage unavailable; fall back to default theme.
  }
  return DEFAULT_THEME;
}

function readLegacyMotion(): boolean {
  try {
    return window.localStorage.getItem(MOTION_STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

function sanitizeHiddenWidgets(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of raw) {
    if (typeof item === "string") {
      const trimmed = item.trim();
      if (trimmed && !seen.has(trimmed)) {
        seen.add(trimmed);
        result.push(trimmed);
      }
    }
  }
  return result;
}

function sanitizeSavedFilters(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === "string" && key.trim()) {
      result[key] = value;
    }
  }
  return result;
}

function readScopedPreferences(scopeKey: string): ScopedPreferences {
  const defaultPrefs: ScopedPreferences = {
    theme: readLegacyTheme(),
    reduceMotion: readLegacyMotion(),
    hiddenWidgets: [],
    savedFilters: {},
  };

  try {
    const raw = window.localStorage.getItem(scopeKey);
    if (!raw) return defaultPrefs;
    const parsed = JSON.parse(raw) as Record<string, unknown> | null;
    if (!parsed || typeof parsed !== "object") return defaultPrefs;

    return {
      theme: isThemeId(typeof parsed.theme === "string" ? parsed.theme : null)
        ? (parsed.theme as ThemeId)
        : defaultPrefs.theme,
      reduceMotion:
        typeof parsed.reduceMotion === "boolean"
          ? parsed.reduceMotion
          : defaultPrefs.reduceMotion,
      hiddenWidgets: sanitizeHiddenWidgets(parsed.hiddenWidgets),
      savedFilters: sanitizeSavedFilters(parsed.savedFilters),
    };
  } catch {
    return defaultPrefs;
  }
}

function writeScopedPreferences(scopeKey: string, prefs: ScopedPreferences) {
  try {
    window.localStorage.setItem(scopeKey, JSON.stringify(prefs));
  } catch {
    // Storage may be full or blocked; keep in-memory state.
  }
}

export function PreferencesProvider({
  children,
  username,
  nodeId,
}: PreferencesProviderProps) {
  const [resolvedUser, setResolvedUser] = useState<string | null>(username ?? null);
  const [resolvedNode, setResolvedNode] = useState<string | null>(nodeId ?? null);

  useEffect(() => {
    if (username !== undefined) {
      setResolvedUser(username);
    }
  }, [username]);

  useEffect(() => {
    if (nodeId !== undefined) {
      setResolvedNode(nodeId);
    }
  }, [nodeId]);

  useEffect(() => {
    if (username !== undefined && nodeId !== undefined) return;
    let cancelled = false;

    async function syncScope() {
      if (username === undefined) {
        try {
          const res = await fetch("/api/auth/me", { credentials: "same-origin" });
          if (!cancelled && res.ok) {
            const data = (await res.json()) as { user?: { username?: string } };
            if (typeof data.user?.username === "string") {
              setResolvedUser(data.user.username);
            }
          }
        } catch {
          // Ignore network/auth errors; stay on anonymous scope.
        }
      }

      if (nodeId === undefined) {
        try {
          const res = await fetch("/api/fleet/active", { credentials: "same-origin" });
          if (!cancelled && res.ok) {
            const data = (await res.json()) as { nodeId?: string | null };
            const id =
              typeof data.nodeId === "string" && data.nodeId !== "node_primary"
                ? data.nodeId
                : null;
            setResolvedNode(id);
          }
        } catch {
          // Ignore network errors; stay on primary node scope.
        }
      }
    }

    void syncScope();

    function onFocusOrNodeChange() {
      if (nodeId === undefined) {
        void syncScope();
      }
    }

    window.addEventListener("focus", onFocusOrNodeChange);
    window.addEventListener("clouddeck:node-changed", onFocusOrNodeChange);
    return () => {
      cancelled = true;
      window.removeEventListener("focus", onFocusOrNodeChange);
      window.removeEventListener("clouddeck:node-changed", onFocusOrNodeChange);
    };
  }, [username, nodeId]);

  const scopeKey = useMemo(
    () => buildScopeKey(resolvedUser, resolvedNode),
    [resolvedUser, resolvedNode],
  );

  const [theme, setThemeState] = useState<ThemeId>(DEFAULT_THEME);
  const [reduceMotion, setReduceMotionState] = useState(false);
  const [hiddenWidgets, setHiddenWidgetsState] = useState<string[]>([]);
  const [savedFilters, setSavedFiltersState] = useState<Record<string, string>>({});

  const latestPrefsRef = useRef<ScopedPreferences>({
    theme: DEFAULT_THEME,
    reduceMotion: false,
    hiddenWidgets: [],
    savedFilters: {},
  });

  useEffect(() => {
    // Clear previous scope's in-memory state and reload for the active user/node.
    const loaded = readScopedPreferences(scopeKey);
    latestPrefsRef.current = loaded;
    setThemeState(loaded.theme);
    setReduceMotionState(loaded.reduceMotion);
    setHiddenWidgetsState(loaded.hiddenWidgets);
    setSavedFiltersState(loaded.savedFilters);
    applyThemeToDocument(loaded.theme);
    applyMotionToDocument(loaded.reduceMotion);
  }, [scopeKey]);

  const persist = useCallback(
    (updater: (prev: ScopedPreferences) => ScopedPreferences) => {
      const next = updater(latestPrefsRef.current);
      latestPrefsRef.current = next;
      writeScopedPreferences(scopeKey, next);
      return next;
    },
    [scopeKey],
  );

  const setTheme = useCallback(
    (value: ThemeId) => {
      setThemeState(value);
      applyThemeToDocument(value);
      try {
        window.localStorage.setItem(THEME_STORAGE_KEY, value);
      } catch {
        // The theme still applies to this page view.
      }
      persist((prev) => ({ ...prev, theme: value }));
    },
    [persist],
  );

  const setReduceMotion = useCallback(
    (value: boolean) => {
      setReduceMotionState(value);
      applyMotionToDocument(value);
      try {
        window.localStorage.setItem(MOTION_STORAGE_KEY, String(value));
      } catch {
        // The preference still applies to this page view.
      }
      persist((prev) => ({ ...prev, reduceMotion: value }));
    },
    [persist],
  );

  const setHiddenWidgets = useCallback(
    (widgetIds: string[]) => {
      const sanitized = sanitizeHiddenWidgets(widgetIds);
      setHiddenWidgetsState(sanitized);
      persist((prev) => ({ ...prev, hiddenWidgets: sanitized }));
    },
    [persist],
  );

  const setWidgetHidden = useCallback(
    (widgetId: string, hidden: boolean) => {
      const trimmed = widgetId.trim();
      if (!trimmed) return;
      setHiddenWidgetsState((prev) => {
        const exists = prev.includes(trimmed);
        if (hidden && exists) return prev;
        if (!hidden && !exists) return prev;
        const next = hidden ? [...prev, trimmed] : prev.filter((id) => id !== trimmed);
        persist((current) => ({ ...current, hiddenWidgets: next }));
        return next;
      });
    },
    [persist],
  );

  const toggleWidget = useCallback(
    (widgetId: string) => {
      const trimmed = widgetId.trim();
      if (!trimmed) return;
      setHiddenWidgetsState((prev) => {
        const next = prev.includes(trimmed)
          ? prev.filter((id) => id !== trimmed)
          : [...prev, trimmed];
        persist((current) => ({ ...current, hiddenWidgets: next }));
        return next;
      });
    },
    [persist],
  );

  const isWidgetHidden = useCallback(
    (widgetId: string) => hiddenWidgets.includes(widgetId),
    [hiddenWidgets],
  );

  const getSavedFilter = useCallback(
    (key: string, fallback = "") => savedFilters[key] ?? fallback,
    [savedFilters],
  );

  const setSavedFilter = useCallback(
    (key: string, value: string) => {
      const trimmed = key.trim();
      if (!trimmed) return;
      setSavedFiltersState((prev) => {
        if (prev[trimmed] === value) return prev;
        const next = { ...prev, [trimmed]: value };
        persist((current) => ({ ...current, savedFilters: next }));
        return next;
      });
    },
    [persist],
  );

  const clearSavedFilter = useCallback(
    (key: string) => {
      setSavedFiltersState((prev) => {
        if (!Object.prototype.hasOwnProperty.call(prev, key)) return prev;
        const next = { ...prev };
        delete next[key];
        persist((current) => ({ ...current, savedFilters: next }));
        return next;
      });
    },
    [persist],
  );

  const resetPreferences = useCallback(() => {
    const defaults: ScopedPreferences = {
      theme: DEFAULT_THEME,
      reduceMotion: false,
      hiddenWidgets: [],
      savedFilters: {},
    };
    latestPrefsRef.current = defaults;
    setThemeState(defaults.theme);
    setReduceMotionState(defaults.reduceMotion);
    setHiddenWidgetsState(defaults.hiddenWidgets);
    setSavedFiltersState(defaults.savedFilters);
    applyThemeToDocument(defaults.theme);
    applyMotionToDocument(defaults.reduceMotion);
    try {
      window.localStorage.removeItem(scopeKey);
      window.localStorage.removeItem(THEME_STORAGE_KEY);
      window.localStorage.removeItem(MOTION_STORAGE_KEY);
    } catch {
      // Storage may be blocked; in-memory state is already reset.
    }
  }, [scopeKey]);

  const value = useMemo(
    () => ({
      theme,
      setTheme,
      reduceMotion,
      setReduceMotion,
      hiddenWidgets,
      isWidgetHidden,
      toggleWidget,
      setWidgetHidden,
      setHiddenWidgets,
      savedFilters,
      getSavedFilter,
      setSavedFilter,
      clearSavedFilter,
      resetPreferences,
      scopeKey,
    }),
    [
      theme,
      setTheme,
      reduceMotion,
      setReduceMotion,
      hiddenWidgets,
      isWidgetHidden,
      toggleWidget,
      setWidgetHidden,
      setHiddenWidgets,
      savedFilters,
      getSavedFilter,
      setSavedFilter,
      clearSavedFilter,
      resetPreferences,
      scopeKey,
    ],
  );

  return (
    <PreferencesContext.Provider value={value}>
      <MotionConfig reducedMotion={reduceMotion ? "always" : "user"}>{children}</MotionConfig>
    </PreferencesContext.Provider>
  );
}

export function usePreferences(): PreferencesValue {
  const value = useContext(PreferencesContext);
  if (!value) {
    throw new Error("usePreferences must be used inside PreferencesProvider");
  }
  return value;
}
