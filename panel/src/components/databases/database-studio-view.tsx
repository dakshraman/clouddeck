"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Bookmark,
  ChevronLeft,
  ChevronRight,
  Code2,
  Copy,
  Database,
  Download,
  History,
  KeyRound,
  Layers,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Search,
  Table2,
  Terminal,
  Trash2,
  X,
} from "lucide-react";
import type { MySQLListDatabasesResponse } from "@/lib/types";
import { apiFetch, apiPost } from "@/components/api";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button, buttonClass } from "@/components/ui/button";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/components/ui/cn";
import { formatBytes } from "@/components/format";

type StudioEngine = "mysql" | "postgres" | "redis";
type StudioTab = "browse" | "structure" | "sql";

interface RedisKeyInfo {
  key: string;
  type: string;
  ttl: number;
  value?: string;
}

interface RedisExecResult {
  command: string;
  result: unknown;
  output: string;
  type: string;
  durationMs: number;
}

interface RowFieldState {
  value: string;
  isNull: boolean;
  omit: boolean;
}

interface TableInfo {
  name: string;
  schema?: string;
  type: string;
  rows: number;
  sizeBytes: number;
  collation?: string;
}

interface ColumnInfo {
  name: string;
  type: string;
  nullable: boolean;
  defaultValue: string | null;
  key?: string;
  extra?: string;
}

interface IndexInfo {
  name: string;
  columns: string;
  unique: boolean;
  primary: boolean;
  type?: string;
}

interface TableSchema {
  table: string;
  schema?: string;
  columns: ColumnInfo[];
  indexes: IndexInfo[];
}

interface QueryResult {
  columns: string[];
  rows: (string | null)[][];
  rowCount: number;
  totalCount?: number | null;
  message?: string;
  durationMs: number;
  truncated?: boolean;
}

interface PgDatabase {
  name: string;
}

const HISTORY_KEY = "clouddeck_db_studio_history_v1";
const SAVED_QUERIES_KEY = "clouddeck_db_studio_saved_v1";

interface SavedQuery {
  id: string;
  name: string;
  sql: string;
  engine?: StudioEngine;
  createdAt: string;
}

interface ColumnDefInput {
  name: string;
  type: string;
  nullable: boolean;
  defaultValue: string;
  primaryKey: boolean;
  autoIncrement: boolean;
}

const COMMON_COLUMN_TYPES = [
  "BIGINT",
  "INT",
  "VARCHAR(255)",
  "TEXT",
  "BOOLEAN",
  "TIMESTAMP",
  "TIMESTAMPTZ",
  "DATE",
  "DECIMAL(10,2)",
  "JSON",
  "JSONB",
];

function toCsv(columns: string[], rows: (string | null)[][]): string {
  const esc = (v: string | null) => {
    if (v === null) return "";
    const s = String(v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [columns.map((c) => esc(c)).join(","), ...rows.map((r) => r.map(esc).join(","))].join("\n");
}

function toJson(columns: string[], rows: (string | null)[][]): string {
  const objects = rows.map((row) => {
    const obj: Record<string, string | null> = {};
    columns.forEach((col, i) => {
      obj[col] = row[i] ?? null;
    });
    return obj;
  });
  return JSON.stringify(objects, null, 2);
}

function downloadText(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function buildRowWhere(
  row: (string | null)[],
  columns: string[],
  schema: TableSchema | null,
): Record<string, string | null> {
  const pkCols = new Set<string>();
  if (schema) {
    for (const col of schema.columns) {
      if (col.key === "PRI") pkCols.add(col.name);
    }
    if (pkCols.size === 0) {
      const pkIdx = schema.indexes.find((idx) => idx.primary);
      if (pkIdx?.columns) {
        for (const c of pkIdx.columns.split(",")) {
          const trimmed = c.trim();
          if (trimmed) pkCols.add(trimmed);
        }
      }
    }
  }

  const where: Record<string, string | null> = {};
  if (pkCols.size > 0) {
    columns.forEach((col, i) => {
      if (pkCols.has(col)) {
        where[col] = row[i] ?? null;
      }
    });
    if (Object.keys(where).length > 0) return where;
  }

  // Fallback to first non-null column(s) or first column
  for (let i = 0; i < columns.length && Object.keys(where).length < 2; i++) {
    if (row[i] !== null) {
      where[columns[i]] = row[i];
    }
  }
  if (Object.keys(where).length === 0 && columns.length > 0) {
    where[columns[0]] = row[0] ?? null;
  }
  return where;
}

function formatRedisTtl(ttl: number): string {
  if (ttl === -1) return "No expiry";
  if (ttl === -2) return "Missing";
  if (ttl < 60) return `${ttl}s`;
  if (ttl < 3600) return `${Math.floor(ttl / 60)}m ${ttl % 60}s`;
  return `${Math.floor(ttl / 3600)}h ${Math.floor((ttl % 3600) / 60)}m`;
}

export function DatabaseStudioView() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const rawEngine = searchParams.get("engine");
  const initialEngine: StudioEngine =
    rawEngine === "postgres" ? "postgres" : rawEngine === "redis" ? "redis" : "mysql";
  const initialDb = searchParams.get("db") ?? "";

  const [engine, setEngine] = useState<StudioEngine>(initialEngine);
  const [databases, setDatabases] = useState<string[]>([]);
  const [dbLoading, setDbLoading] = useState(true);
  const [selectedDb, setSelectedDb] = useState(initialDb);

  const [tables, setTables] = useState<TableInfo[]>([]);
  const [tablesLoading, setTablesLoading] = useState(false);
  const [tablesError, setTablesError] = useState<string | null>(null);
  const [tableFilter, setTableFilter] = useState("");

  const [selectedTable, setSelectedTable] = useState<TableInfo | null>(null);
  const [tab, setTab] = useState<StudioTab>("browse");

  // Browse state
  const [browseResult, setBrowseResult] = useState<QueryResult | null>(null);
  const [browseLoading, setBrowseLoading] = useState(false);
  const [browseError, setBrowseError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(50);
  const [sortCol, setSortCol] = useState("");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const [rowSearch, setRowSearch] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");

  // Structure state
  const [schemaData, setSchemaData] = useState<TableSchema | null>(null);
  const [schemaLoading, setSchemaLoading] = useState(false);
  const [schemaError, setSchemaError] = useState<string | null>(null);

  // SQL console state
  const [sql, setSql] = useState("SELECT 1 AS ok;");
  const [sqlResult, setSqlResult] = useState<QueryResult | null>(null);
  const [sqlLoading, setSqlLoading] = useState(false);
  const [sqlError, setSqlError] = useState<string | null>(null);
  const [history, setHistory] = useState<string[]>([]);
  const [savedQueries, setSavedQueries] = useState<SavedQuery[]>([]);
  const [saveQueryOpen, setSaveQueryOpen] = useState(false);
  const [saveQueryName, setSaveQueryName] = useState("");

  // DDL builder state
  const [createTableOpen, setCreateTableOpen] = useState(false);
  const [newTableName, setNewTableName] = useState("");
  const [newTableSchema, setNewTableSchema] = useState("public");
  const [newTableColumns, setNewTableColumns] = useState<ColumnDefInput[]>([
    { name: "id", type: "BIGINT", nullable: false, defaultValue: "", primaryKey: true, autoIncrement: true },
    { name: "name", type: "VARCHAR(255)", nullable: false, defaultValue: "", primaryKey: false, autoIncrement: false },
  ]);
  const [createTableSaving, setCreateTableSaving] = useState(false);
  const [createTableError, setCreateTableError] = useState<string | null>(null);

  // Clone DB modal state
  const [cloneDbOpen, setCloneDbOpen] = useState(false);
  const [cloneTargetName, setCloneTargetName] = useState("");
  const [cloneSaving, setCloneSaving] = useState(false);
  const [cloneError, setCloneError] = useState<string | null>(null);

  const [addColOpen, setAddColOpen] = useState(false);
  const [addCol, setAddCol] = useState<ColumnDefInput>({
    name: "",
    type: "VARCHAR(255)",
    nullable: true,
    defaultValue: "",
    primaryKey: false,
    autoIncrement: false,
  });
  const [ddlSaving, setDdlSaving] = useState(false);
  const [ddlError, setDdlError] = useState<string | null>(null);
  const [confirmDropCol, setConfirmDropCol] = useState<string | null>(null);

  const [addIdxOpen, setAddIdxOpen] = useState(false);
  const [newIdxName, setNewIdxName] = useState("");
  const [newIdxCols, setNewIdxCols] = useState<string[]>([]);
  const [newIdxUnique, setNewIdxUnique] = useState(false);
  const [confirmDropIdx, setConfirmDropIdx] = useState<string | null>(null);

  // Cell inspector modal
  const [inspectedCell, setInspectedCell] = useState<{
    column: string;
    value: string | null;
    rowIndex?: number;
  } | null>(null);
  const [copiedNotice, setCopiedNotice] = useState<string | null>(null);

  // Row CRUD modals
  const [insertOpen, setInsertOpen] = useState(false);
  const [insertFields, setInsertFields] = useState<Record<string, RowFieldState>>({});
  const [insertSaving, setInsertSaving] = useState(false);
  const [insertError, setInsertError] = useState<string | null>(null);

  const [editRowIndex, setEditRowIndex] = useState<number | null>(null);
  const [editFields, setEditFields] = useState<Record<string, RowFieldState>>({});
  const [editSaving, setEditSaving] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  const [deleteRowIndex, setDeleteRowIndex] = useState<number | null>(null);
  const [deleteSaving, setDeleteSaving] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  // Redis Studio state
  const [redisPattern, setRedisPattern] = useState("*");
  const [appliedRedisPattern, setAppliedRedisPattern] = useState("*");
  const [redisKeys, setRedisKeys] = useState<RedisKeyInfo[]>([]);
  const [redisKeysLoading, setRedisKeysLoading] = useState(false);
  const [redisKeysError, setRedisKeysError] = useState<string | null>(null);
  const [selectedRedisKey, setSelectedRedisKey] = useState<RedisKeyInfo | null>(null);
  const [redisCommand, setRedisCommand] = useState("INFO server");
  const [redisResult, setRedisResult] = useState<RedisExecResult | null>(null);
  const [redisExecLoading, setRedisExecLoading] = useState(false);
  const [redisExecError, setRedisExecError] = useState<string | null>(null);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(HISTORY_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as unknown;
        if (Array.isArray(parsed)) {
          setHistory(parsed.filter((x): x is string => typeof x === "string").slice(0, 15));
        }
      }
      const rawSaved = localStorage.getItem(SAVED_QUERIES_KEY);
      if (rawSaved) {
        const parsedSaved = JSON.parse(rawSaved) as unknown;
        if (Array.isArray(parsedSaved)) {
          setSavedQueries(
            parsedSaved.filter(
              (x): x is SavedQuery =>
                typeof x === "object" &&
                x !== null &&
                typeof (x as SavedQuery).id === "string" &&
                typeof (x as SavedQuery).name === "string" &&
                typeof (x as SavedQuery).sql === "string",
            ),
          );
        }
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  const syncUrl = useCallback(
    (nextEngine: StudioEngine, nextDb: string) => {
      const params = new URLSearchParams();
      params.set("engine", nextEngine);
      if (nextDb) params.set("db", nextDb);
      router.replace(`/databases/studio?${params.toString()}`, { scroll: false });
    },
    [router],
  );

  const loadDatabases = useCallback(
    async (targetEngine: StudioEngine, preferredDb?: string) => {
      if (targetEngine === "redis") {
        setDatabases([]);
        setSelectedDb("");
        setDbLoading(false);
        setTablesError(null);
        syncUrl("redis", "");
        return;
      }
      setDbLoading(true);
      setTablesError(null);
      try {
        let names: string[] = [];
        if (targetEngine === "mysql") {
          const res = await apiFetch<MySQLListDatabasesResponse>("/api/mysql/databases");
          names = res.databases.map((d) => d.name);
        } else {
          const res = await apiFetch<{ databases: PgDatabase[] }>("/api/postgres/databases");
          names = res.databases.map((d) => d.name);
        }
        setDatabases(names);
        const nextDb =
          preferredDb && names.includes(preferredDb)
            ? preferredDb
            : names[0] ?? "";
        setSelectedDb(nextDb);
        syncUrl(targetEngine, nextDb);
      } catch (err) {
        setDatabases([]);
        setSelectedDb("");
        setTablesError(err instanceof Error ? err.message : "Failed to load databases");
      } finally {
        setDbLoading(false);
      }
    },
    [syncUrl],
  );

  const loadRedisKeys = useCallback(async (patternOverride?: string) => {
    setRedisKeysLoading(true);
    setRedisKeysError(null);
    try {
      const pattern = (patternOverride ?? appliedRedisPattern).trim() || "*";
      const qs = new URLSearchParams({ pattern, limit: "200" }).toString();
      const res = await apiFetch<{ keys: RedisKeyInfo[] }>(`/api/databases/studio/redis/keys?${qs}`);
      const list = res.keys ?? [];
      setRedisKeys(list);
      setSelectedRedisKey((prev) =>
        prev ? list.find((k) => k.key === prev.key) ?? null : null,
      );
    } catch (err) {
      setRedisKeys([]);
      setRedisKeysError(err instanceof Error ? err.message : "Failed to load Redis keys");
    } finally {
      setRedisKeysLoading(false);
    }
  }, [appliedRedisPattern]);

  useEffect(() => {
    if (engine === "redis") {
      void loadRedisKeys();
    }
  }, [engine, loadRedisKeys]);

  useEffect(() => {
    void loadDatabases(engine, initialDb);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const loadTables = useCallback(async (targetEngine: StudioEngine, db: string) => {
    if (!db) {
      setTables([]);
      setSelectedTable(null);
      return;
    }
    setTablesLoading(true);
    setTablesError(null);
    try {
      const qs = new URLSearchParams({ engine: targetEngine, db }).toString();
      const res = await apiFetch<{ tables: TableInfo[] }>(`/api/databases/studio/tables?${qs}`);
      setTables(res.tables);
      setSelectedTable((prev) => {
        if (prev && res.tables.some((t) => t.name === prev.name && t.schema === prev.schema)) {
          return prev;
        }
        return res.tables[0] ?? null;
      });
    } catch (err) {
      setTables([]);
      setSelectedTable(null);
      setTablesError(err instanceof Error ? err.message : "Failed to load tables");
    } finally {
      setTablesLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadTables(engine, selectedDb);
  }, [engine, selectedDb, loadTables]);

  const loadRows = useCallback(async () => {
    if (!selectedDb || !selectedTable) {
      setBrowseResult(null);
      return;
    }
    setBrowseLoading(true);
    setBrowseError(null);
    try {
      const params = new URLSearchParams({
        engine,
        db: selectedDb,
        table: selectedTable.name,
        page: String(page),
        limit: String(limit),
      });
      if (selectedTable.schema) params.set("schema", selectedTable.schema);
      if (sortCol) {
        params.set("sort", sortCol);
        params.set("dir", sortDir);
      }
      if (appliedSearch) params.set("search", appliedSearch);
      const data = await apiFetch<QueryResult>(`/api/databases/studio/rows?${params.toString()}`);
      setBrowseResult(data);
    } catch (err) {
      setBrowseError(err instanceof Error ? err.message : "Failed to load rows");
    } finally {
      setBrowseLoading(false);
    }
  }, [engine, selectedDb, selectedTable, page, limit, sortCol, sortDir, appliedSearch]);

  const loadSchema = useCallback(async () => {
    if (!selectedDb || !selectedTable) {
      setSchemaData(null);
      return;
    }
    setSchemaLoading(true);
    setSchemaError(null);
    try {
      const params = new URLSearchParams({
        engine,
        db: selectedDb,
        table: selectedTable.name,
      });
      if (selectedTable.schema) params.set("schema", selectedTable.schema);
      const data = await apiFetch<TableSchema>(`/api/databases/studio/schema?${params.toString()}`);
      setSchemaData(data);
    } catch (err) {
      setSchemaError(err instanceof Error ? err.message : "Failed to load schema");
    } finally {
      setSchemaLoading(false);
    }
  }, [engine, selectedDb, selectedTable]);

  useEffect(() => {
    if (engine === "redis") return;
    if (tab === "browse") {
      void loadRows();
      void loadSchema();
    } else if (tab === "structure") {
      void loadSchema();
    }
  }, [engine, tab, loadRows, loadSchema]);

  function onSelectEngine(next: StudioEngine) {
    if (next === engine) return;
    setEngine(next);
    setSelectedTable(null);
    setBrowseResult(null);
    setSchemaData(null);
    setSqlResult(null);
    setPage(1);
    setSortCol("");
    setRowSearch("");
    setAppliedSearch("");
    void loadDatabases(next);
  }

  function onSelectDb(nextDb: string) {
    setSelectedDb(nextDb);
    setSelectedTable(null);
    setBrowseResult(null);
    setSchemaData(null);
    setPage(1);
    setSortCol("");
    setRowSearch("");
    setAppliedSearch("");
    syncUrl(engine, nextDb);
  }

  function onSelectTable(table: TableInfo) {
    setSelectedTable(table);
    setPage(1);
    setSortCol("");
    setRowSearch("");
    setAppliedSearch("");
    if (tab === "sql") setTab("browse");
  }

  function toggleSort(col: string) {
    if (sortCol === col) {
      setSortDir((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setSortCol(col);
      setSortDir("asc");
    }
    setPage(1);
  }

  async function runQuery(statement?: string) {
    const queryText = (statement ?? sql).trim();
    if (!queryText || !selectedDb) return;
    setSqlLoading(true);
    setSqlError(null);
    try {
      const res = await apiPost<QueryResult>("/api/databases/studio/query", {
        engine,
        db: selectedDb,
        sql: queryText,
      });
      setSqlResult(res);
      setHistory((prev) => {
        const next = [queryText, ...prev.filter((item) => item !== queryText)].slice(0, 15);
        try {
          localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
        } catch {
          // ignore
        }
        return next;
      });
    } catch (err) {
      setSqlError(err instanceof Error ? err.message : "Query execution failed");
    } finally {
      setSqlLoading(false);
    }
  }

  function openInsertModal() {
    if (!selectedTable) return;
    const cols = schemaData?.columns.length
      ? schemaData.columns
      : (browseResult?.columns ?? []).map((name) => ({
          name,
          type: "text",
          nullable: true,
          defaultValue: null,
          key: "",
          extra: "",
        }));
    const initial: Record<string, RowFieldState> = {};
    for (const col of cols) {
      const hasAuto =
        Boolean(col.extra?.toLowerCase().includes("auto_increment")) ||
        col.defaultValue !== null;
      initial[col.name] = {
        value: "",
        isNull: false,
        omit: hasAuto,
      };
    }
    setInsertFields(initial);
    setInsertError(null);
    setInsertOpen(true);
  }

  async function handleInsertSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedDb || !selectedTable) return;
    setInsertSaving(true);
    setInsertError(null);
    try {
      const values: Record<string, string | null> = {};
      for (const [col, state] of Object.entries(insertFields)) {
        if (state.omit) continue;
        values[col] = state.isNull ? null : state.value;
      }
      await apiPost("/api/databases/studio/row", {
        engine,
        db: selectedDb,
        table: selectedTable.name,
        schema: selectedTable.schema,
        values,
      });
      setInsertOpen(false);
      notifyCopy("Row inserted");
      void loadRows();
      void loadTables(engine, selectedDb);
    } catch (err) {
      setInsertError(err instanceof Error ? err.message : "Failed to insert row");
    } finally {
      setInsertSaving(false);
    }
  }

  function openEditModal(rIdx: number) {
    if (!browseResult) return;
    const row = browseResult.rows[rIdx];
    if (!row) return;
    const initial: Record<string, RowFieldState> = {};
    browseResult.columns.forEach((col, cIdx) => {
      const val = row[cIdx] ?? null;
      initial[col] = {
        value: val === null ? "" : val,
        isNull: val === null,
        omit: false,
      };
    });
    setEditFields(initial);
    setEditError(null);
    setEditRowIndex(rIdx);
  }

  async function handleEditSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedDb || !selectedTable || !browseResult || editRowIndex === null) return;
    const row = browseResult.rows[editRowIndex];
    if (!row) return;
    setEditSaving(true);
    setEditError(null);
    try {
      const where = buildRowWhere(row, browseResult.columns, schemaData);
      const updates: Record<string, string | null> = {};
      browseResult.columns.forEach((col, cIdx) => {
        const origVal = row[cIdx] ?? null;
        const field = editFields[col];
        if (!field) return;
        const nextVal = field.isNull ? null : field.value;
        if (nextVal !== origVal) {
          updates[col] = nextVal;
        }
      });
      if (Object.keys(updates).length === 0) {
        setEditRowIndex(null);
        return;
      }
      await apiFetch("/api/databases/studio/row", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          engine,
          db: selectedDb,
          table: selectedTable.name,
          schema: selectedTable.schema,
          where,
          updates,
        }),
      });
      setEditRowIndex(null);
      notifyCopy("Row updated");
      void loadRows();
    } catch (err) {
      setEditError(err instanceof Error ? err.message : "Failed to update row");
    } finally {
      setEditSaving(false);
    }
  }

  async function handleDeleteConfirm() {
    if (!selectedDb || !selectedTable || !browseResult || deleteRowIndex === null) return;
    const row = browseResult.rows[deleteRowIndex];
    if (!row) return;
    setDeleteSaving(true);
    setDeleteError(null);
    try {
      const where = buildRowWhere(row, browseResult.columns, schemaData);
      await apiFetch("/api/databases/studio/row", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          engine,
          db: selectedDb,
          table: selectedTable.name,
          schema: selectedTable.schema,
          where,
        }),
      });
      setDeleteRowIndex(null);
      notifyCopy("Row deleted");
      void loadRows();
      void loadTables(engine, selectedDb);
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : "Failed to delete row");
    } finally {
      setDeleteSaving(false);
    }
  }

  function persistSavedQueries(next: SavedQuery[]) {
    setSavedQueries(next);
    try {
      localStorage.setItem(SAVED_QUERIES_KEY, JSON.stringify(next));
    } catch {
      // ignore storage errors
    }
  }

  function handleSaveQuery(e: React.FormEvent) {
    e.preventDefault();
    const trimmedSql = sql.trim();
    if (!trimmedSql) return;
    const label = saveQueryName.trim() || trimmedSql.split("\n")[0].slice(0, 48);
    const entry: SavedQuery = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      name: label,
      sql: trimmedSql,
      engine,
      createdAt: new Date().toISOString(),
    };
    persistSavedQueries([entry, ...savedQueries].slice(0, 50));
    setSaveQueryName("");
    setSaveQueryOpen(false);
    notifyCopy("Query bookmarked");
  }

  function handleDeleteSavedQuery(id: string) {
    persistSavedQueries(savedQueries.filter((q) => q.id !== id));
  }

  function openCloneDbModal() {
    if (!selectedDb || (engine !== "mysql" && engine !== "postgres")) return;
    setCloneTargetName(`${selectedDb}_clone`);
    setCloneError(null);
    setCloneDbOpen(true);
  }

  async function handleCloneDb(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedDb || (engine !== "mysql" && engine !== "postgres")) return;
    const target = cloneTargetName.trim();
    if (!target) {
      setCloneError("Target database name is required.");
      return;
    }
    if (target === selectedDb) {
      setCloneError("Target database name must be different from the source database.");
      return;
    }
    setCloneSaving(true);
    setCloneError(null);
    try {
      await apiPost("/api/databases/studio/clone", {
        engine,
        source: selectedDb,
        target,
      });
      setCloneDbOpen(false);
      setSelectedTable(null);
      setBrowseResult(null);
      setSchemaData(null);
      setPage(1);
      setSortCol("");
      setRowSearch("");
      setAppliedSearch("");
      notifyCopy(`Database ${selectedDb} cloned to ${target}`);
      await loadDatabases(engine, target);
    } catch (err) {
      setCloneError(err instanceof Error ? err.message : "Failed to clone database");
    } finally {
      setCloneSaving(false);
    }
  }

  function openCreateTableModal() {
    setNewTableName("");
    setNewTableSchema("public");
    setNewTableColumns([
      { name: "id", type: "BIGINT", nullable: false, defaultValue: "", primaryKey: true, autoIncrement: true },
      { name: "name", type: "VARCHAR(255)", nullable: false, defaultValue: "", primaryKey: false, autoIncrement: false },
    ]);
    setCreateTableError(null);
    setCreateTableOpen(true);
  }

  async function handleCreateTable(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedDb || engine === "redis") return;
    const tbl = newTableName.trim();
    if (!tbl) {
      setCreateTableError("Table name is required.");
      return;
    }
    const validCols = newTableColumns.filter((c) => c.name.trim() !== "" && c.type.trim() !== "");
    if (validCols.length === 0) {
      setCreateTableError("At least one column with name and type is required.");
      return;
    }
    setCreateTableSaving(true);
    setCreateTableError(null);
    try {
      await apiPost("/api/databases/studio/table", {
        engine,
        db: selectedDb,
        table: tbl,
        schema: engine === "postgres" ? newTableSchema.trim() || "public" : undefined,
        columns: validCols.map((c) => ({
          name: c.name.trim(),
          type: c.type.trim(),
          nullable: c.nullable,
          defaultValue: c.defaultValue.trim() ? c.defaultValue.trim() : null,
          primaryKey: c.primaryKey,
          autoIncrement: c.autoIncrement,
        })),
      });
      setCreateTableOpen(false);
      notifyCopy(`Table ${tbl} created`);
      await loadTables(engine, selectedDb);
      const nextTable: TableInfo = {
        name: tbl,
        schema: engine === "postgres" ? newTableSchema.trim() || "public" : undefined,
        type: "BASE TABLE",
        rows: 0,
        sizeBytes: 0,
      };
      setSelectedTable(nextTable);
      setTab("structure");
    } catch (err) {
      setCreateTableError(err instanceof Error ? err.message : "Failed to create table");
    } finally {
      setCreateTableSaving(false);
    }
  }

  async function handleAddColumn(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedDb || !selectedTable || engine === "redis") return;
    if (!addCol.name.trim() || !addCol.type.trim()) {
      setDdlError("Column name and type are required.");
      return;
    }
    setDdlSaving(true);
    setDdlError(null);
    try {
      await apiPost("/api/databases/studio/column", {
        engine,
        db: selectedDb,
        table: selectedTable.name,
        schema: selectedTable.schema,
        column: {
          name: addCol.name.trim(),
          type: addCol.type.trim(),
          nullable: addCol.nullable,
          defaultValue: addCol.defaultValue.trim() ? addCol.defaultValue.trim() : null,
          primaryKey: addCol.primaryKey,
          autoIncrement: addCol.autoIncrement,
        },
      });
      setAddColOpen(false);
      setAddCol({
        name: "",
        type: "VARCHAR(255)",
        nullable: true,
        defaultValue: "",
        primaryKey: false,
        autoIncrement: false,
      });
      notifyCopy("Column added");
      void loadSchema();
    } catch (err) {
      setDdlError(err instanceof Error ? err.message : "Failed to add column");
    } finally {
      setDdlSaving(false);
    }
  }

  async function handleDropColumn(colName: string) {
    if (!selectedDb || !selectedTable || engine === "redis") return;
    setDdlSaving(true);
    setDdlError(null);
    try {
      await apiFetch("/api/databases/studio/column", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          engine,
          db: selectedDb,
          table: selectedTable.name,
          schema: selectedTable.schema,
          column: colName,
        }),
      });
      setConfirmDropCol(null);
      notifyCopy(`Dropped column ${colName}`);
      void loadSchema();
      void loadTables(engine, selectedDb);
    } catch (err) {
      setDdlError(err instanceof Error ? err.message : "Failed to drop column");
    } finally {
      setDdlSaving(false);
    }
  }

  async function handleCreateIndex(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedDb || !selectedTable || engine === "redis") return;
    const idxName = newIdxName.trim();
    if (!idxName || newIdxCols.length === 0) {
      setDdlError("Index name and at least one column are required.");
      return;
    }
    setDdlSaving(true);
    setDdlError(null);
    try {
      await apiPost("/api/databases/studio/index", {
        engine,
        db: selectedDb,
        table: selectedTable.name,
        schema: selectedTable.schema,
        name: idxName,
        columns: newIdxCols,
        unique: newIdxUnique,
      });
      setAddIdxOpen(false);
      setNewIdxName("");
      setNewIdxCols([]);
      setNewIdxUnique(false);
      notifyCopy(`Index ${idxName} created`);
      void loadSchema();
    } catch (err) {
      setDdlError(err instanceof Error ? err.message : "Failed to create index");
    } finally {
      setDdlSaving(false);
    }
  }

  async function handleDropIndex(idxName: string) {
    if (!selectedDb || !selectedTable || engine === "redis") return;
    setDdlSaving(true);
    setDdlError(null);
    try {
      await apiFetch("/api/databases/studio/index", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          engine,
          db: selectedDb,
          table: selectedTable.name,
          schema: selectedTable.schema,
          name: idxName,
        }),
      });
      setConfirmDropIdx(null);
      notifyCopy(`Dropped index ${idxName}`);
      void loadSchema();
    } catch (err) {
      setDdlError(err instanceof Error ? err.message : "Failed to drop index");
    } finally {
      setDdlSaving(false);
    }
  }

  async function runRedisCommand(cmdOverride?: string) {
    const cmd = (cmdOverride ?? redisCommand).trim();
    if (!cmd) return;
    if (cmdOverride) setRedisCommand(cmdOverride);
    setRedisExecLoading(true);
    setRedisExecError(null);
    try {
      const res = await apiPost<RedisExecResult>("/api/databases/studio/redis/exec", {
        command: cmd,
      });
      setRedisResult(res);
      const upper = cmd.toUpperCase();
      if (upper.startsWith("SET ") || upper.startsWith("DEL ") || upper.startsWith("FLUSH")) {
        void loadRedisKeys();
      }
    } catch (err) {
      setRedisExecError(err instanceof Error ? err.message : "Redis command failed");
    } finally {
      setRedisExecLoading(false);
    }
  }

  const filteredTables = useMemo(() => {
    const q = tableFilter.trim().toLowerCase();
    if (!q) return tables;
    return tables.filter((t) => t.name.toLowerCase().includes(q));
  }, [tables, tableFilter]);

  const totalRows = browseResult?.totalCount ?? null;
  const totalPages = totalRows !== null ? Math.max(1, Math.ceil(totalRows / limit)) : 1;

  function notifyCopy(label: string) {
    setCopiedNotice(label);
    setTimeout(() => setCopiedNotice(null), 1800);
  }

  return (
    <div className="space-y-5">
      {/* Top Studio Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <Link href="/databases" className={buttonClass("ghost", "sm")}>
            <ArrowLeft size={14} aria-hidden="true" />
            Databases
          </Link>
          <div className="flex items-center gap-2">
            <Database size={18} className="text-brand" aria-hidden="true" />
            <h1 className="text-lg font-semibold tracking-tight text-foreground">Database Studio</h1>
          </div>
          {copiedNotice ? (
            <Badge variant="green" className="text-xs">
              {copiedNotice}
            </Badge>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Engine Switcher */}
          <div className="inline-flex rounded-lg border border-border bg-muted/40 p-0.5">
            <button
              type="button"
              onClick={() => onSelectEngine("mysql")}
              className={cn(
                "cursor-pointer rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
                engine === "mysql"
                  ? "bg-card text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              MySQL / MariaDB
            </button>
            <button
              type="button"
              onClick={() => onSelectEngine("postgres")}
              className={cn(
                "cursor-pointer rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
                engine === "postgres"
                  ? "bg-card text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              PostgreSQL
            </button>
            <button
              type="button"
              onClick={() => onSelectEngine("redis")}
              className={cn(
                "cursor-pointer rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
                engine === "redis"
                  ? "bg-card text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              Redis
            </button>
          </div>

          {engine !== "redis" ? (
            <>
              {/* Database Selector */}
              <div className="min-w-48">
                <Select
                  aria-label="Select database"
                  value={selectedDb}
                  onChange={(e) => onSelectDb(e.target.value)}
                  disabled={dbLoading || databases.length === 0}
                  className="h-8 text-xs font-mono"
                >
                  {databases.length === 0 ? (
                    <option value="">No databases</option>
                  ) : (
                    databases.map((name) => (
                      <option key={name} value={name}>
                        {name}
                      </option>
                    ))
                  )}
                </Select>
              </div>

              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  void loadTables(engine, selectedDb);
                  if (tab === "browse") void loadRows();
                  if (tab === "structure") void loadSchema();
                }}
                disabled={!selectedDb}
              >
                <RefreshCw size={14} aria-hidden="true" />
                Refresh
              </Button>

              {(engine === "mysql" || engine === "postgres") && selectedDb ? (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={openCloneDbModal}
                >
                  <Copy size={14} aria-hidden="true" />
                  Clone DB
                </Button>
              ) : null}
            </>
          ) : (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void loadRedisKeys()}
              disabled={redisKeysLoading}
            >
              <RefreshCw size={14} className={redisKeysLoading ? "animate-spin" : ""} aria-hidden="true" />
              Refresh Keys
            </Button>
          )}
        </div>
      </div>

      {tablesError && engine !== "redis" ? <Alert variant="error">{tablesError}</Alert> : null}

      {engine === "redis" ? (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-[300px_minmax(0,1fr)] items-start">
          {/* Left Redis Key Explorer */}
          <Card className="overflow-hidden">
            <CardHeader className="py-3 px-4">
              <div className="flex items-center justify-between w-full">
                <CardTitle className="text-sm">Redis Keys</CardTitle>
                <Badge variant="neutral" className="text-[11px] font-mono">
                  {redisKeys.length}
                </Badge>
              </div>
            </CardHeader>
            <CardBody className="p-3 pt-0 grid gap-2.5">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const next = redisPattern.trim() || "*";
                  setAppliedRedisPattern(next);
                  void loadRedisKeys(next);
                }}
                className="flex items-center gap-1.5"
              >
                <div className="relative flex-1">
                  <Search size={13} className="absolute left-2.5 top-2.5 text-muted-foreground" />
                  <Input
                    value={redisPattern}
                    onChange={(e) => setRedisPattern(e.target.value)}
                    placeholder="Pattern (e.g. *)"
                    className="h-8 pl-8 text-xs font-mono"
                  />
                </div>
                <Button type="submit" variant="secondary" size="sm">
                  Filter
                </Button>
              </form>

              {redisKeysError ? <Alert variant="error">{redisKeysError}</Alert> : null}

              {redisKeysLoading ? (
                <div className="grid gap-1.5 py-1">
                  <Skeleton className="h-8" />
                  <Skeleton className="h-8" />
                  <Skeleton className="h-8" />
                </div>
              ) : redisKeys.length === 0 ? (
                <p className="py-6 text-center text-xs text-muted-foreground">
                  No keys matching <span className="font-mono">{appliedRedisPattern}</span>.
                </p>
              ) : (
                <div className="max-h-[62vh] overflow-y-auto grid gap-1 pr-0.5">
                  {redisKeys.map((item) => {
                    const active = selectedRedisKey?.key === item.key;
                    return (
                      <button
                        key={item.key}
                        type="button"
                        onClick={() => {
                          setSelectedRedisKey(item);
                          void runRedisCommand(`GET ${item.key}`);
                        }}
                        className={cn(
                          "flex w-full cursor-pointer flex-col gap-1 rounded-md px-2.5 py-2 text-left text-xs transition-colors border",
                          active
                            ? "border-brand/40 bg-brand/10 text-foreground"
                            : "border-transparent text-foreground/85 hover:bg-muted/60",
                        )}
                      >
                        <div className="flex items-center justify-between gap-2 min-w-0">
                          <span className="truncate font-mono font-medium">{item.key}</span>
                          <Badge variant="neutral" className="shrink-0 text-[10px] font-mono">
                            {item.type}
                          </Badge>
                        </div>
                        <span className="text-[10px] font-mono text-muted-foreground">
                          TTL: {formatRedisTtl(item.ttl)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </CardBody>
          </Card>

          {/* Right Redis Command Console */}
          <Card className="overflow-hidden min-w-0">
            <CardHeader className="py-3 px-4 border-b border-border">
              <div className="flex flex-wrap items-center justify-between gap-2 w-full">
                <CardTitle className="text-sm flex items-center gap-2">
                  <Terminal size={15} className="text-brand" />
                  Redis Command Console
                </CardTitle>
                <span className="text-[11px] font-mono text-muted-foreground">127.0.0.1:6379</span>
              </div>
            </CardHeader>
            <CardBody className="p-4 grid gap-4">
              {selectedRedisKey ? (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/20 px-3 py-2 text-xs">
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <span className="font-mono font-medium text-foreground truncate max-w-xs">
                      {selectedRedisKey.key}
                    </span>
                    <Badge variant="indigo" className="text-[10px] font-mono">
                      {selectedRedisKey.type}
                    </Badge>
                    <span className="text-[11px] font-mono text-muted-foreground">
                      TTL: {formatRedisTtl(selectedRedisKey.ttl)}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        void navigator.clipboard.writeText(selectedRedisKey.key);
                        notifyCopy("Copied key");
                      }}
                    >
                      <Copy size={12} />
                      Copy
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => void runRedisCommand(`GET ${selectedRedisKey.key}`)}
                    >
                      GET
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="text-red-400 hover:text-red-500"
                      onClick={() => void runRedisCommand(`DEL ${selectedRedisKey.key}`)}
                    >
                      DEL
                    </Button>
                  </div>
                </div>
              ) : null}

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  {[
                    { label: "INFO", cmd: "INFO server" },
                    { label: "KEYS *", cmd: "KEYS *" },
                    {
                      label: "GET",
                      cmd: selectedRedisKey ? `GET ${selectedRedisKey.key}` : "GET mykey",
                    },
                    {
                      label: "SET",
                      cmd: selectedRedisKey ? `SET ${selectedRedisKey.key} "value"` : 'SET mykey "value"',
                    },
                    {
                      label: "DEL",
                      cmd: selectedRedisKey ? `DEL ${selectedRedisKey.key}` : "DEL mykey",
                    },
                  ].map((chip) => (
                    <button
                      key={chip.label}
                      type="button"
                      onClick={() => setRedisCommand(chip.cmd)}
                      className="cursor-pointer rounded border border-border bg-muted/40 px-2 py-1 text-[11px] font-mono text-muted-foreground hover:text-foreground"
                    >
                      {chip.label}
                    </button>
                  ))}
                </div>
                <span className="text-[11px] text-muted-foreground">Ctrl+Enter to run</span>
              </div>

              <textarea
                value={redisCommand}
                onChange={(e) => setRedisCommand(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                    e.preventDefault();
                    void runRedisCommand();
                  }
                }}
                rows={3}
                spellCheck={false}
                placeholder='Enter Redis command (e.g. GET key, SET key "val", DEL key, INFO, KEYS *)'
                className="w-full rounded-lg border border-input bg-background/80 p-3 font-mono text-xs text-foreground focus:border-brand focus:outline-none"
              />

              <div className="flex items-center justify-between gap-2">
                <Button
                  type="button"
                  onClick={() => void runRedisCommand()}
                  loading={redisExecLoading}
                  disabled={!redisCommand.trim()}
                >
                  <Play size={13} />
                  Run command
                </Button>
                {redisResult ? (
                  <span className="text-xs font-mono text-muted-foreground">
                    {redisResult.type} · {redisResult.durationMs}ms
                  </span>
                ) : null}
              </div>

              {redisExecError ? <Alert variant="error">{redisExecError}</Alert> : null}

              {redisResult ? (
                <pre className="max-h-96 overflow-auto rounded-lg border border-border bg-background/70 p-3 font-mono text-xs text-foreground whitespace-pre-wrap break-all">
                  {redisResult.output || JSON.stringify(redisResult.result, null, 2)}
                </pre>
              ) : null}
            </CardBody>
          </Card>
        </div>
      ) : (
        /* Main Split Workspace (SQL) */
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-[260px_minmax(0,1fr)] items-start">
        {/* Left Table Explorer */}
        <Card className="overflow-hidden">
          <CardHeader className="py-3 px-4">
            <div className="flex items-center justify-between w-full">
              <CardTitle className="text-sm">Tables</CardTitle>
              <div className="flex items-center gap-1.5">
                {selectedDb ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={openCreateTableModal}
                    title="Create Table"
                    className="h-6 px-1.5 text-[11px]"
                  >
                    <Plus size={12} />
                    New
                  </Button>
                ) : null}
                <Badge variant="neutral" className="text-[11px] font-mono">
                  {tables.length}
                </Badge>
              </div>
            </div>
          </CardHeader>
          <CardBody className="p-3 pt-0 grid gap-2.5">
            <div className="relative">
              <Search size={13} className="absolute left-2.5 top-2.5 text-muted-foreground" />
              <Input
                value={tableFilter}
                onChange={(e) => setTableFilter(e.target.value)}
                placeholder="Filter tables..."
                className="h-8 pl-8 text-xs"
              />
            </div>

            {tablesLoading ? (
              <div className="grid gap-1.5 py-1">
                <Skeleton className="h-7" />
                <Skeleton className="h-7" />
                <Skeleton className="h-7" />
              </div>
            ) : filteredTables.length === 0 ? (
              <p className="py-6 text-center text-xs text-muted-foreground">
                {selectedDb ? "No tables found." : "Select a database."}
              </p>
            ) : (
              <div className="max-h-[62vh] overflow-y-auto grid gap-0.5 pr-0.5">
                {filteredTables.map((t) => {
                  const active =
                    selectedTable?.name === t.name && selectedTable?.schema === t.schema;
                  return (
                    <button
                      key={`${t.schema ?? ""}:${t.name}`}
                      type="button"
                      onClick={() => onSelectTable(t)}
                      className={cn(
                        "flex w-full cursor-pointer items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-xs transition-colors",
                        active
                          ? "bg-brand/15 text-brand font-medium"
                          : "text-foreground/85 hover:bg-muted/60",
                      )}
                    >
                      <span className="flex items-center gap-1.5 min-w-0">
                        <Table2 size={13} className="shrink-0 opacity-75" />
                        <span className="truncate font-mono">{t.name}</span>
                      </span>
                      <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                        {t.rows.toLocaleString()}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </CardBody>
        </Card>

        {/* Right Main Workspace */}
        <Card className="overflow-hidden min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-2.5">
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setTab("browse")}
                className={cn(
                  "flex cursor-pointer items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
                  tab === "browse"
                    ? "bg-brand/15 text-brand"
                    : "text-muted-foreground hover:text-foreground hover:bg-muted/50",
                )}
              >
                <Table2 size={13} />
                Browse Data
              </button>
              <button
                type="button"
                onClick={() => setTab("structure")}
                className={cn(
                  "flex cursor-pointer items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
                  tab === "structure"
                    ? "bg-brand/15 text-brand"
                    : "text-muted-foreground hover:text-foreground hover:bg-muted/50",
                )}
              >
                <Layers size={13} />
                Structure
              </button>
              <button
                type="button"
                onClick={() => setTab("sql")}
                className={cn(
                  "flex cursor-pointer items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
                  tab === "sql"
                    ? "bg-brand/15 text-brand"
                    : "text-muted-foreground hover:text-foreground hover:bg-muted/50",
                )}
              >
                <Code2 size={13} />
                SQL Console
              </button>
            </div>

            {selectedTable ? (
              <div className="flex items-center gap-2 text-xs text-muted-foreground font-mono">
                <span className="text-foreground">
                  {selectedTable.schema ? `${selectedTable.schema}.` : ""}
                  {selectedTable.name}
                </span>
                <span>·</span>
                <span>{formatBytes(selectedTable.sizeBytes)}</span>
              </div>
            ) : null}
          </div>

          {/* TAB 1: BROWSE DATA */}
          {tab === "browse" ? (
            <div className="grid">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/20 px-4 py-2.5">
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    setPage(1);
                    setAppliedSearch(rowSearch.trim());
                  }}
                  className="flex items-center gap-2 flex-1 min-w-52 max-w-md"
                >
                  <div className="relative flex-1">
                    <Search size={13} className="absolute left-2.5 top-2.5 text-muted-foreground" />
                    <Input
                      value={rowSearch}
                      onChange={(e) => setRowSearch(e.target.value)}
                      placeholder="Search rows across columns..."
                      className="h-8 pl-8 text-xs"
                    />
                  </div>
                  <Button type="submit" variant="secondary" size="sm" disabled={!selectedTable}>
                    Search
                  </Button>
                  {appliedSearch ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setRowSearch("");
                        setAppliedSearch("");
                        setPage(1);
                      }}
                    >
                      Clear
                    </Button>
                  ) : null}
                </form>

                <div className="flex items-center gap-2">
                  <Select
                    aria-label="Rows per page"
                    value={String(limit)}
                    onChange={(e) => {
                      setLimit(Number(e.target.value));
                      setPage(1);
                    }}
                    className="h-8 w-24 text-xs"
                  >
                    <option value="25">25 rows</option>
                    <option value="50">50 rows</option>
                    <option value="100">100 rows</option>
                  </Select>
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={!selectedTable}
                    onClick={openInsertModal}
                  >
                    <Plus size={13} />
                    Insert Row
                  </Button>
                  {browseResult && browseResult.columns.length > 0 ? (
                    <>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          void navigator.clipboard.writeText(toJson(browseResult.columns, browseResult.rows));
                          notifyCopy("Copied JSON");
                        }}
                      >
                        <Copy size={13} />
                        JSON
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() =>
                          downloadText(
                            `${selectedTable?.name ?? "export"}.csv`,
                            toCsv(browseResult.columns, browseResult.rows),
                            "text/csv;charset=utf-8",
                          )
                        }
                      >
                        <Download size={13} />
                        CSV
                      </Button>
                    </>
                  ) : null}
                </div>
              </div>

              {browseError ? (
                <div className="p-4">
                  <Alert variant="error">{browseError}</Alert>
                </div>
              ) : null}

              {browseLoading ? (
                <div className="p-4 grid gap-2">
                  <Skeleton className="h-8" />
                  <Skeleton className="h-8" />
                  <Skeleton className="h-8" />
                  <Skeleton className="h-8" />
                </div>
              ) : !selectedTable ? (
                <div className="py-14 text-center text-sm text-muted-foreground">
                  Select a table from the explorer to browse its rows.
                </div>
              ) : browseResult ? (
                <>
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b border-border bg-muted/30 text-muted-foreground">
                          {browseResult.columns.map((col) => {
                            const active = sortCol === col;
                            return (
                              <th key={col} className="px-3.5 py-2.5 text-left font-medium whitespace-nowrap">
                                <button
                                  type="button"
                                  onClick={() => toggleSort(col)}
                                  className="inline-flex cursor-pointer items-center gap-1 hover:text-foreground font-mono"
                                >
                                  {col}
                                  {active ? (
                                    sortDir === "asc" ? <ArrowUp size={12} /> : <ArrowDown size={12} />
                                  ) : null}
                                </button>
                              </th>
                            );
                          })}
                          <th className="px-3.5 py-2.5 text-right font-medium whitespace-nowrap">
                            Actions
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {browseResult.rows.length === 0 ? (
                          <tr>
                            <td
                              colSpan={Math.max(1, browseResult.columns.length + 1)}
                              className="px-4 py-10 text-center text-muted-foreground"
                            >
                              No matching rows.
                            </td>
                          </tr>
                        ) : (
                          browseResult.rows.map((row, rIdx) => (
                            <tr key={rIdx} className="border-t border-border hover:bg-muted/30">
                              {browseResult.columns.map((col, cIdx) => {
                                const val = row[cIdx] ?? null;
                                return (
                                  <td
                                    key={cIdx}
                                    onClick={() =>
                                      setInspectedCell({ column: col, value: val, rowIndex: rIdx })
                                    }
                                    className="max-w-64 truncate px-3.5 py-2 font-mono cursor-pointer hover:bg-muted/50"
                                    title={val ?? "NULL"}
                                  >
                                    {val === null ? (
                                      <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                                        NULL
                                      </span>
                                    ) : (
                                      val
                                    )}
                                  </td>
                                );
                              })}
                              <td className="px-3.5 py-2 text-right whitespace-nowrap">
                                <div className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => openEditModal(rIdx)}
                                    className="cursor-pointer rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                                    title="Edit row"
                                    aria-label="Edit row"
                                  >
                                    <Pencil size={13} />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setDeleteError(null);
                                      setDeleteRowIndex(rIdx);
                                    }}
                                    className="cursor-pointer rounded p-1 text-muted-foreground hover:bg-red-500/10 hover:text-red-400"
                                    title="Delete row"
                                    aria-label="Delete row"
                                  >
                                    <Trash2 size={13} />
                                  </button>
                                </div>
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-4 py-2.5 text-xs text-muted-foreground">
                    <span>
                      {totalRows !== null ? `${totalRows.toLocaleString()} total rows` : `${browseResult.rowCount} rows`} ·{" "}
                      {browseResult.durationMs}ms
                    </span>
                    <div className="flex items-center gap-2">
                      <span>
                        Page {page} of {totalPages}
                      </span>
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={page <= 1}
                        onClick={() => setPage((p) => Math.max(1, p - 1))}
                      >
                        <ChevronLeft size={13} />
                      </Button>
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={page >= totalPages}
                        onClick={() => setPage((p) => p + 1)}
                      >
                        <ChevronRight size={13} />
                      </Button>
                    </div>
                  </div>
                </>
              ) : null}
            </div>
          ) : null}

          {/* TAB 2: STRUCTURE */}
          {tab === "structure" ? (
            <div className="p-4 grid gap-6">
              {schemaError ? <Alert variant="error">{schemaError}</Alert> : null}
              {ddlError ? <Alert variant="error">{ddlError}</Alert> : null}
              {schemaLoading ? (
                <div className="grid gap-2">
                  <Skeleton className="h-8" />
                  <Skeleton className="h-8" />
                  <Skeleton className="h-8" />
                </div>
              ) : !selectedTable ? (
                <div className="py-12 text-center grid gap-3 justify-items-center text-sm text-muted-foreground">
                  <p>Select a table from the explorer to inspect columns and indexes.</p>
                  {selectedDb ? (
                    <Button type="button" variant="outline" size="sm" onClick={openCreateTableModal}>
                      <Plus size={13} />
                      Create Table
                    </Button>
                  ) : null}
                </div>
              ) : schemaData ? (
                <>
                  <div className="grid gap-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                        Columns ({schemaData.columns.length})
                      </h3>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          setDdlError(null);
                          setAddColOpen((v) => !v);
                        }}
                      >
                        <Plus size={12} />
                        Add Column
                      </Button>
                    </div>

                    {addColOpen ? (
                      <form
                        onSubmit={handleAddColumn}
                        className="rounded-lg border border-border bg-muted/20 p-3 grid gap-3"
                      >
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                          <Input
                            value={addCol.name}
                            onChange={(e) => setAddCol((p) => ({ ...p, name: e.target.value }))}
                            placeholder="Column name"
                            className="h-8 text-xs font-mono"
                            required
                          />
                          <Input
                            list="studio-col-types"
                            value={addCol.type}
                            onChange={(e) => setAddCol((p) => ({ ...p, type: e.target.value }))}
                            placeholder="Type (e.g. VARCHAR(255))"
                            className="h-8 text-xs font-mono"
                            required
                          />
                          <Input
                            value={addCol.defaultValue}
                            onChange={(e) => setAddCol((p) => ({ ...p, defaultValue: e.target.value }))}
                            placeholder="Default value (optional)"
                            className="h-8 text-xs font-mono"
                          />
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div className="flex flex-wrap items-center gap-4 text-xs text-muted-foreground">
                            <label className="inline-flex items-center gap-1.5 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={addCol.nullable}
                                onChange={(e) => setAddCol((p) => ({ ...p, nullable: e.target.checked }))}
                              />
                              Nullable
                            </label>
                            <label className="inline-flex items-center gap-1.5 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={addCol.primaryKey}
                                onChange={(e) => setAddCol((p) => ({ ...p, primaryKey: e.target.checked }))}
                              />
                              Primary Key
                            </label>
                          </div>
                          <div className="flex items-center gap-2">
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() => setAddColOpen(false)}
                            >
                              Cancel
                            </Button>
                            <Button type="submit" variant="primary" size="sm" loading={ddlSaving}>
                              Save Column
                            </Button>
                          </div>
                        </div>
                      </form>
                    ) : null}

                    <div className="overflow-x-auto rounded-lg border border-border">
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="bg-muted/30 text-muted-foreground">
                            <th className="px-3.5 py-2 text-left font-medium">Column</th>
                            <th className="px-3.5 py-2 text-left font-medium">Type</th>
                            <th className="px-3.5 py-2 text-left font-medium">Nullable</th>
                            <th className="px-3.5 py-2 text-left font-medium">Default</th>
                            <th className="px-3.5 py-2 text-left font-medium">Key / Extra</th>
                            <th className="px-3.5 py-2 text-right font-medium">Actions</th>
                          </tr>
                        </thead>
                        <tbody>
                          {schemaData.columns.map((col) => (
                            <tr key={col.name} className="border-t border-border">
                              <td className="px-3.5 py-2 font-mono font-medium text-foreground">
                                <span className="inline-flex items-center gap-1.5">
                                  {col.key === "PRI" ? (
                                    <KeyRound size={12} className="text-amber-400" />
                                  ) : null}
                                  {col.name}
                                </span>
                              </td>
                              <td className="px-3.5 py-2 font-mono text-muted-foreground">{col.type}</td>
                              <td className="px-3.5 py-2">
                                <Badge variant={col.nullable ? "neutral" : "indigo"} className="text-[10px]">
                                  {col.nullable ? "NULL" : "NOT NULL"}
                                </Badge>
                              </td>
                              <td className="px-3.5 py-2 font-mono text-muted-foreground">
                                {col.defaultValue ?? "—"}
                              </td>
                              <td className="px-3.5 py-2 font-mono text-muted-foreground">
                                {[col.key, col.extra].filter(Boolean).join(" · ") || "—"}
                              </td>
                              <td className="px-3.5 py-2 text-right">
                                {confirmDropCol === col.name ? (
                                  <span className="inline-flex items-center gap-1">
                                    <Button
                                      type="button"
                                      variant="danger"
                                      size="sm"
                                      loading={ddlSaving}
                                      onClick={() => void handleDropColumn(col.name)}
                                      className="h-6 px-2 text-[11px]"
                                    >
                                      Confirm
                                    </Button>
                                    <Button
                                      type="button"
                                      variant="ghost"
                                      size="sm"
                                      onClick={() => setConfirmDropCol(null)}
                                      className="h-6 px-1.5 text-[11px]"
                                    >
                                      Cancel
                                    </Button>
                                  </span>
                                ) : (
                                  <button
                                    type="button"
                                    title={`Drop column ${col.name}`}
                                    onClick={() => setConfirmDropCol(col.name)}
                                    className="cursor-pointer rounded p-1 text-muted-foreground hover:bg-danger/10 hover:text-danger"
                                  >
                                    <Trash2 size={13} />
                                  </button>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  <div className="grid gap-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                        Indexes ({schemaData.indexes.length})
                      </h3>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          setDdlError(null);
                          setNewIdxName(`idx_${selectedTable.name}_`);
                          setNewIdxCols(schemaData.columns[0] ? [schemaData.columns[0].name] : []);
                          setAddIdxOpen((v) => !v);
                        }}
                      >
                        <Plus size={12} />
                        Create Index
                      </Button>
                    </div>

                    {addIdxOpen ? (
                      <form
                        onSubmit={handleCreateIndex}
                        className="rounded-lg border border-border bg-muted/20 p-3 grid gap-3"
                      >
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                          <Input
                            value={newIdxName}
                            onChange={(e) => setNewIdxName(e.target.value)}
                            placeholder="Index name (e.g. idx_users_email)"
                            className="h-8 text-xs font-mono"
                            required
                          />
                          <label className="inline-flex items-center gap-2 text-xs text-muted-foreground cursor-pointer px-1">
                            <input
                              type="checkbox"
                              checked={newIdxUnique}
                              onChange={(e) => setNewIdxUnique(e.target.checked)}
                            />
                            Unique index
                          </label>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[11px] text-muted-foreground mr-1">Columns:</span>
                          {schemaData.columns.map((c) => {
                            const selected = newIdxCols.includes(c.name);
                            return (
                              <button
                                key={c.name}
                                type="button"
                                onClick={() =>
                                  setNewIdxCols((prev) =>
                                    prev.includes(c.name)
                                      ? prev.filter((x) => x !== c.name)
                                      : [...prev, c.name],
                                  )
                                }
                                className={cn(
                                  "cursor-pointer rounded border px-2 py-0.5 font-mono text-[11px] transition-colors",
                                  selected
                                    ? "border-brand bg-brand/15 text-brand font-medium"
                                    : "border-border bg-background/60 text-muted-foreground hover:text-foreground",
                                )}
                              >
                                {c.name}
                              </button>
                            );
                          })}
                        </div>
                        <div className="flex justify-end gap-2">
                          <Button type="button" variant="ghost" size="sm" onClick={() => setAddIdxOpen(false)}>
                            Cancel
                          </Button>
                          <Button type="submit" variant="primary" size="sm" loading={ddlSaving}>
                            Save Index
                          </Button>
                        </div>
                      </form>
                    ) : null}

                    {schemaData.indexes.length === 0 ? (
                      <p className="text-xs text-muted-foreground">No indexes defined.</p>
                    ) : (
                      <div className="overflow-x-auto rounded-lg border border-border">
                        <table className="w-full text-xs">
                          <thead>
                            <tr className="bg-muted/30 text-muted-foreground">
                              <th className="px-3.5 py-2 text-left font-medium">Name</th>
                              <th className="px-3.5 py-2 text-left font-medium">Columns</th>
                              <th className="px-3.5 py-2 text-left font-medium">Attributes</th>
                              <th className="px-3.5 py-2 text-left font-medium">Type</th>
                              <th className="px-3.5 py-2 text-right font-medium">Actions</th>
                            </tr>
                          </thead>
                          <tbody>
                            {schemaData.indexes.map((idx) => (
                              <tr key={idx.name} className="border-t border-border">
                                <td className="px-3.5 py-2 font-mono text-foreground">{idx.name}</td>
                                <td className="px-3.5 py-2 font-mono text-muted-foreground">{idx.columns}</td>
                                <td className="px-3.5 py-2">
                                  <div className="flex items-center gap-1">
                                    {idx.primary ? <Badge variant="amber">PRIMARY</Badge> : null}
                                    {idx.unique && !idx.primary ? <Badge variant="green">UNIQUE</Badge> : null}
                                    {!idx.unique && !idx.primary ? <Badge variant="neutral">INDEX</Badge> : null}
                                  </div>
                                </td>
                                <td className="px-3.5 py-2 font-mono text-muted-foreground">
                                  {idx.type || "—"}
                                </td>
                                <td className="px-3.5 py-2 text-right">
                                  {idx.primary ? (
                                    <span className="text-[11px] text-muted-foreground">—</span>
                                  ) : confirmDropIdx === idx.name ? (
                                    <span className="inline-flex items-center gap-1">
                                      <Button
                                        type="button"
                                        variant="danger"
                                        size="sm"
                                        loading={ddlSaving}
                                        onClick={() => void handleDropIndex(idx.name)}
                                        className="h-6 px-2 text-[11px]"
                                      >
                                        Confirm
                                      </Button>
                                      <Button
                                        type="button"
                                        variant="ghost"
                                        size="sm"
                                        onClick={() => setConfirmDropIdx(null)}
                                        className="h-6 px-1.5 text-[11px]"
                                      >
                                        Cancel
                                      </Button>
                                    </span>
                                  ) : (
                                    <button
                                      type="button"
                                      title={`Drop index ${idx.name}`}
                                      onClick={() => setConfirmDropIdx(idx.name)}
                                      className="cursor-pointer rounded p-1 text-muted-foreground hover:bg-danger/10 hover:text-danger"
                                    >
                                      <Trash2 size={13} />
                                    </button>
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </>
              ) : null}
            </div>
          ) : null}

          {/* TAB 3: SQL CONSOLE */}
          {tab === "sql" ? (
            <div className="p-4 grid gap-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      setSql(
                        selectedTable
                          ? `SELECT * FROM ${
                              engine === "mysql"
                                ? `\`${selectedTable.name}\``
                                : `"${selectedTable.schema || "public"}"."${selectedTable.name}"`
                            } LIMIT 50;`
                          : "SELECT 1 AS ok;",
                      )
                    }
                    className="cursor-pointer rounded border border-border bg-muted/40 px-2 py-1 text-[11px] font-mono text-muted-foreground hover:text-foreground"
                  >
                    SELECT * LIMIT 50
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setSql(
                        engine === "mysql"
                          ? "SHOW TABLES;"
                          : "SELECT schemaname, tablename FROM pg_tables WHERE schemaname NOT IN ('pg_catalog','information_schema');",
                      )
                    }
                    className="cursor-pointer rounded border border-border bg-muted/40 px-2 py-1 text-[11px] font-mono text-muted-foreground hover:text-foreground"
                  >
                    List tables
                  </button>
                </div>
                <span className="text-[11px] text-muted-foreground">Ctrl+Enter to run</span>
              </div>

              <textarea
                value={sql}
                onChange={(e) => setSql(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                    e.preventDefault();
                    void runQuery();
                  }
                }}
                rows={6}
                spellCheck={false}
                placeholder="Write SQL query..."
                className="w-full rounded-lg border border-input bg-background/80 p-3 font-mono text-xs text-foreground focus:border-brand focus:outline-none"
              />

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    onClick={() => void runQuery()}
                    loading={sqlLoading}
                    disabled={!selectedDb || !sql.trim()}
                  >
                    <Play size={13} />
                    Run query
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={!sql.trim()}
                    onClick={() => {
                      setSaveQueryName(sql.trim().split("\n")[0].slice(0, 40));
                      setSaveQueryOpen((v) => !v);
                    }}
                  >
                    <Bookmark size={13} />
                    Bookmark
                  </Button>
                  {sqlResult && sqlResult.columns.length > 0 ? (
                    <>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          void navigator.clipboard.writeText(toJson(sqlResult.columns, sqlResult.rows));
                          notifyCopy("Copied JSON");
                        }}
                      >
                        <Copy size={13} />
                        JSON
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() =>
                          downloadText(
                            `${selectedDb || "query"}-result.csv`,
                            toCsv(sqlResult.columns, sqlResult.rows),
                            "text/csv;charset=utf-8",
                          )
                        }
                      >
                        <Download size={13} />
                        CSV
                      </Button>
                    </>
                  ) : null}
                </div>

                {history.length > 0 ? (
                  <div className="flex items-center gap-1.5">
                    <History size={13} className="text-muted-foreground" />
                    <Select
                      aria-label="Query history"
                      value=""
                      onChange={(e) => {
                        if (e.target.value) setSql(e.target.value);
                      }}
                      className="h-8 max-w-60 text-xs font-mono"
                    >
                      <option value="">Recent queries ({history.length})</option>
                      {history.map((item, idx) => (
                        <option key={idx} value={item}>
                          {item.length > 60 ? `${item.slice(0, 60)}…` : item}
                        </option>
                      ))}
                    </Select>
                  </div>
                ) : null}
              </div>

              {saveQueryOpen ? (
                <form
                  onSubmit={handleSaveQuery}
                  className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-muted/20 p-2.5"
                >
                  <Bookmark size={13} className="text-brand shrink-0" />
                  <Input
                    value={saveQueryName}
                    onChange={(e) => setSaveQueryName(e.target.value)}
                    placeholder="Bookmark name..."
                    className="h-7 flex-1 min-w-44 text-xs"
                    required
                  />
                  <Button type="submit" variant="primary" size="sm" className="h-7 px-2.5 text-xs">
                    Save Bookmark
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setSaveQueryOpen(false)}
                    className="h-7 px-2 text-xs"
                  >
                    Cancel
                  </Button>
                </form>
              ) : null}

              {savedQueries.length > 0 ? (
                <div className="grid gap-1.5">
                  <div className="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
                    <Bookmark size={11} className="text-brand" />
                    <span>Saved Queries ({savedQueries.length})</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {savedQueries.map((item) => (
                      <div
                        key={item.id}
                        className="inline-flex items-center gap-1 rounded-md border border-border bg-muted/30 px-2 py-1 text-[11px]"
                      >
                        <button
                          type="button"
                          onClick={() => setSql(item.sql)}
                          title={item.sql}
                          className="cursor-pointer font-medium text-foreground hover:text-brand truncate max-w-48"
                        >
                          {item.name}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteSavedQuery(item.id)}
                          title="Remove bookmark"
                          className="cursor-pointer text-muted-foreground hover:text-danger"
                        >
                          <X size={11} />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}

              {sqlError ? <Alert variant="error">{sqlError}</Alert> : null}

              {sqlResult ? (
                <div className="grid gap-2">
                  <div className="flex items-center justify-between text-xs text-muted-foreground">
                    <span>
                      {sqlResult.message
                        ? sqlResult.message
                        : `${sqlResult.rowCount} row${sqlResult.rowCount === 1 ? "" : "s"}${
                            sqlResult.truncated ? " (truncated to 500)" : ""
                          }`}
                    </span>
                    <span className="font-mono">{sqlResult.durationMs}ms</span>
                  </div>

                  {sqlResult.columns.length > 0 ? (
                    <div className="overflow-x-auto rounded-lg border border-border">
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="bg-muted/30 text-muted-foreground">
                            {sqlResult.columns.map((c, idx) => (
                              <th key={`${c}-${idx}`} className="px-3.5 py-2 text-left font-mono font-medium whitespace-nowrap">
                                {c}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {sqlResult.rows.map((row, rIdx) => (
                            <tr key={rIdx} className="border-t border-border hover:bg-muted/30">
                              {sqlResult.columns.map((c, cIdx) => {
                                const val = row[cIdx] ?? null;
                                return (
                                  <td
                                    key={cIdx}
                                    onClick={() => setInspectedCell({ column: c, value: val })}
                                    className="max-w-64 truncate px-3.5 py-2 font-mono cursor-pointer hover:bg-muted/50"
                                  >
                                    {val === null ? (
                                      <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                                        NULL
                                      </span>
                                    ) : (
                                      val
                                    )}
                                  </td>
                                );
                              })}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}
        </Card>
      </div>
      )}

      {/* Cell Inspector Modal */}
      {inspectedCell ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
          onClick={() => setInspectedCell(null)}
        >
          <div
            className="w-full max-w-xl rounded-xl border border-border bg-card p-5 shadow-2xl grid gap-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-sm font-semibold text-foreground">
                {inspectedCell.column}
              </span>
              <button
                type="button"
                onClick={() => setInspectedCell(null)}
                className="cursor-pointer rounded p-1 text-muted-foreground hover:text-foreground"
              >
                <X size={16} />
              </button>
            </div>
            <pre className="max-h-96 overflow-auto rounded-lg border border-border bg-background/70 p-3 font-mono text-xs text-foreground whitespace-pre-wrap break-all">
              {inspectedCell.value === null ? "NULL" : inspectedCell.value}
            </pre>
            <div className="flex justify-end gap-2">
              {inspectedCell.rowIndex !== undefined && browseResult ? (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    const idx = inspectedCell.rowIndex;
                    setInspectedCell(null);
                    if (idx !== undefined) openEditModal(idx);
                  }}
                >
                  <Pencil size={13} />
                  Edit Row
                </Button>
              ) : null}
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  void navigator.clipboard.writeText(inspectedCell.value ?? "");
                  notifyCopy("Copied value");
                }}
              >
                <Copy size={13} />
                Copy
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setInspectedCell(null)}>
                Close
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Insert Row Modal */}
      {insertOpen && selectedTable ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
          onClick={() => !insertSaving && setInsertOpen(false)}
        >
          <div
            className="w-full max-w-xl max-h-[85vh] flex flex-col rounded-xl border border-border bg-card p-5 shadow-2xl gap-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-sm font-semibold text-foreground">
                Insert Row · {selectedTable.name}
              </span>
              <button
                type="button"
                disabled={insertSaving}
                onClick={() => setInsertOpen(false)}
                className="cursor-pointer rounded p-1 text-muted-foreground hover:text-foreground disabled:opacity-50"
              >
                <X size={16} />
              </button>
            </div>

            <form onSubmit={handleInsertSubmit} className="flex flex-col gap-3 min-h-0">
              <div className="overflow-y-auto pr-1 grid gap-3 max-h-[55vh]">
                {Object.entries(insertFields).map(([col, field]) => {
                  const colMeta = schemaData?.columns.find((c) => c.name === col);
                  return (
                    <div key={col} className="grid gap-1 rounded-lg border border-border/70 bg-muted/15 p-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono text-xs font-medium text-foreground">{col}</span>
                          {colMeta ? (
                            <span className="font-mono text-[10px] text-muted-foreground">{colMeta.type}</span>
                          ) : null}
                        </div>
                        <div className="flex items-center gap-3 text-[11px] text-muted-foreground">
                          <label className="inline-flex items-center gap-1 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={field.omit}
                              onChange={(e) =>
                                setInsertFields((prev) => ({
                                  ...prev,
                                  [col]: { ...prev[col], omit: e.target.checked },
                                }))
                              }
                            />
                            Default/Omit
                          </label>
                          <label className="inline-flex items-center gap-1 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={field.isNull}
                              disabled={field.omit}
                              onChange={(e) =>
                                setInsertFields((prev) => ({
                                  ...prev,
                                  [col]: { ...prev[col], isNull: e.target.checked, omit: false },
                                }))
                              }
                            />
                            NULL
                          </label>
                        </div>
                      </div>
                      <Input
                        value={field.value}
                        disabled={field.omit || field.isNull}
                        placeholder={
                          field.omit
                            ? colMeta?.defaultValue !== null && colMeta?.defaultValue !== undefined
                              ? `Default: ${colMeta.defaultValue}`
                              : "Omitted (auto/default)"
                            : field.isNull
                              ? "NULL"
                              : "Enter value..."
                        }
                        onChange={(e) =>
                          setInsertFields((prev) => ({
                            ...prev,
                            [col]: { ...prev[col], value: e.target.value, omit: false, isNull: false },
                          }))
                        }
                        className="h-8 text-xs font-mono"
                      />
                    </div>
                  );
                })}
              </div>

              {insertError ? <Alert variant="error">{insertError}</Alert> : null}

              <div className="flex justify-end gap-2 pt-2 border-t border-border">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={insertSaving}
                  onClick={() => setInsertOpen(false)}
                >
                  Cancel
                </Button>
                <Button type="submit" variant="primary" size="sm" loading={insertSaving}>
                  Insert Row
                </Button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {/* Edit Row Modal */}
      {editRowIndex !== null && selectedTable && browseResult ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
          onClick={() => !editSaving && setEditRowIndex(null)}
        >
          <div
            className="w-full max-w-xl max-h-[85vh] flex flex-col rounded-xl border border-border bg-card p-5 shadow-2xl gap-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-sm font-semibold text-foreground">
                Edit Row · {selectedTable.name}
              </span>
              <button
                type="button"
                disabled={editSaving}
                onClick={() => setEditRowIndex(null)}
                className="cursor-pointer rounded p-1 text-muted-foreground hover:text-foreground disabled:opacity-50"
              >
                <X size={16} />
              </button>
            </div>

            <form onSubmit={handleEditSubmit} className="flex flex-col gap-3 min-h-0">
              <div className="overflow-y-auto pr-1 grid gap-3 max-h-[55vh]">
                {browseResult.columns.map((col) => {
                  const field = editFields[col] ?? { value: "", isNull: false, omit: false };
                  const colMeta = schemaData?.columns.find((c) => c.name === col);
                  return (
                    <div key={col} className="grid gap-1 rounded-lg border border-border/70 bg-muted/15 p-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono text-xs font-medium text-foreground">{col}</span>
                          {colMeta ? (
                            <span className="font-mono text-[10px] text-muted-foreground">{colMeta.type}</span>
                          ) : null}
                        </div>
                        <label className="inline-flex items-center gap-1 text-[11px] text-muted-foreground cursor-pointer">
                          <input
                            type="checkbox"
                            checked={field.isNull}
                            onChange={(e) =>
                              setEditFields((prev) => ({
                                ...prev,
                                [col]: { ...prev[col], isNull: e.target.checked },
                              }))
                            }
                          />
                          NULL
                        </label>
                      </div>
                      <Input
                        value={field.value}
                        disabled={field.isNull}
                        placeholder={field.isNull ? "NULL" : ""}
                        onChange={(e) =>
                          setEditFields((prev) => ({
                            ...prev,
                            [col]: { ...prev[col], value: e.target.value, isNull: false },
                          }))
                        }
                        className="h-8 text-xs font-mono"
                      />
                    </div>
                  );
                })}
              </div>

              {editError ? <Alert variant="error">{editError}</Alert> : null}

              <div className="flex justify-end gap-2 pt-2 border-t border-border">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={editSaving}
                  onClick={() => setEditRowIndex(null)}
                >
                  Cancel
                </Button>
                <Button type="submit" variant="primary" size="sm" loading={editSaving}>
                  Save Changes
                </Button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {/* Delete Row Confirmation Modal */}
      {deleteRowIndex !== null && selectedTable && browseResult && browseResult.rows[deleteRowIndex] ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
          onClick={() => !deleteSaving && setDeleteRowIndex(null)}
        >
          <div
            className="w-full max-w-md rounded-xl border border-border bg-card p-5 shadow-2xl grid gap-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-semibold text-foreground">Delete Row</span>
              <button
                type="button"
                disabled={deleteSaving}
                onClick={() => setDeleteRowIndex(null)}
                className="cursor-pointer rounded p-1 text-muted-foreground hover:text-foreground disabled:opacity-50"
              >
                <X size={16} />
              </button>
            </div>
            <p className="text-xs text-muted-foreground leading-relaxed">
              Delete this row from <span className="font-mono text-foreground">{selectedTable.name}</span>?
            </p>
            <pre className="max-h-40 overflow-auto rounded-lg border border-border bg-background/70 p-2.5 font-mono text-[11px] text-foreground">
              {JSON.stringify(
                buildRowWhere(browseResult.rows[deleteRowIndex], browseResult.columns, schemaData),
                null,
                2,
              )}
            </pre>
            {deleteError ? <Alert variant="error">{deleteError}</Alert> : null}
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={deleteSaving}
                onClick={() => setDeleteRowIndex(null)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="danger"
                size="sm"
                loading={deleteSaving}
                onClick={() => void handleDeleteConfirm()}
              >
                Delete Row
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      <datalist id="studio-col-types">
        {COMMON_COLUMN_TYPES.map((t) => (
          <option key={t} value={t} />
        ))}
      </datalist>

      {/* Create Table Modal */}
      {createTableOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
          onClick={() => !createTableSaving && setCreateTableOpen(false)}
        >
          <div
            className="w-full max-w-3xl max-h-[90vh] overflow-y-auto rounded-xl border border-border bg-card p-5 shadow-2xl grid gap-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Table2 size={16} className="text-brand" />
                <span className="text-sm font-semibold text-foreground">
                  Create Table ({selectedDb})
                </span>
              </div>
              <button
                type="button"
                disabled={createTableSaving}
                onClick={() => setCreateTableOpen(false)}
                className="cursor-pointer rounded p-1 text-muted-foreground hover:text-foreground disabled:opacity-50"
              >
                <X size={16} />
              </button>
            </div>

            <form onSubmit={handleCreateTable} className="grid gap-4">
              <div className={cn("grid gap-3", engine === "postgres" ? "sm:grid-cols-2" : "grid-cols-1")}>
                <div className="grid gap-1">
                  <label className="text-xs font-medium text-muted-foreground">Table Name</label>
                  <Input
                    value={newTableName}
                    onChange={(e) => setNewTableName(e.target.value)}
                    placeholder="e.g. users"
                    className="h-8 text-xs font-mono"
                    required
                  />
                </div>
                {engine === "postgres" ? (
                  <div className="grid gap-1">
                    <label className="text-xs font-medium text-muted-foreground">Schema</label>
                    <Input
                      value={newTableSchema}
                      onChange={(e) => setNewTableSchema(e.target.value)}
                      placeholder="public"
                      className="h-8 text-xs font-mono"
                    />
                  </div>
                ) : null}
              </div>

              <div className="grid gap-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-muted-foreground">
                    Columns ({newTableColumns.length})
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      setNewTableColumns((prev) => [
                        ...prev,
                        {
                          name: "",
                          type: "VARCHAR(255)",
                          nullable: true,
                          defaultValue: "",
                          primaryKey: false,
                          autoIncrement: false,
                        },
                      ])
                    }
                  >
                    <Plus size={12} />
                    Add Column
                  </Button>
                </div>

                <div className="grid gap-2">
                  {newTableColumns.map((col, idx) => (
                    <div
                      key={idx}
                      className="rounded-lg border border-border bg-muted/20 p-2.5 grid gap-2"
                    >
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                        <Input
                          value={col.name}
                          onChange={(e) =>
                            setNewTableColumns((prev) =>
                              prev.map((c, i) => (i === idx ? { ...c, name: e.target.value } : c)),
                            )
                          }
                          placeholder="Column name"
                          className="h-8 text-xs font-mono"
                          required
                        />
                        <Input
                          list="studio-col-types"
                          value={col.type}
                          onChange={(e) =>
                            setNewTableColumns((prev) =>
                              prev.map((c, i) => (i === idx ? { ...c, type: e.target.value } : c)),
                            )
                          }
                          placeholder="Type (e.g. VARCHAR(255))"
                          className="h-8 text-xs font-mono"
                          required
                        />
                        <Input
                          value={col.defaultValue}
                          onChange={(e) =>
                            setNewTableColumns((prev) =>
                              prev.map((c, i) => (i === idx ? { ...c, defaultValue: e.target.value } : c)),
                            )
                          }
                          placeholder="Default (optional)"
                          className="h-8 text-xs font-mono"
                        />
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
                        <div className="flex flex-wrap items-center gap-4">
                          <label className="inline-flex items-center gap-1.5 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={col.nullable}
                              onChange={(e) =>
                                setNewTableColumns((prev) =>
                                  prev.map((c, i) => (i === idx ? { ...c, nullable: e.target.checked } : c)),
                                )
                              }
                            />
                            Nullable
                          </label>
                          <label className="inline-flex items-center gap-1.5 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={col.primaryKey}
                              onChange={(e) =>
                                setNewTableColumns((prev) =>
                                  prev.map((c, i) => (i === idx ? { ...c, primaryKey: e.target.checked } : c)),
                                )
                              }
                            />
                            Primary Key
                          </label>
                          <label className="inline-flex items-center gap-1.5 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={col.autoIncrement}
                              onChange={(e) =>
                                setNewTableColumns((prev) =>
                                  prev.map((c, i) => (i === idx ? { ...c, autoIncrement: e.target.checked } : c)),
                                )
                              }
                            />
                            Auto Increment
                          </label>
                        </div>
                        {newTableColumns.length > 1 ? (
                          <button
                            type="button"
                            onClick={() =>
                              setNewTableColumns((prev) => prev.filter((_, i) => i !== idx))
                            }
                            className="cursor-pointer text-muted-foreground hover:text-danger"
                            title="Remove column"
                          >
                            <Trash2 size={13} />
                          </button>
                        ) : null}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {createTableError ? <Alert variant="error">{createTableError}</Alert> : null}

              <div className="flex justify-end gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={createTableSaving}
                  onClick={() => setCreateTableOpen(false)}
                >
                  Cancel
                </Button>
                <Button type="submit" variant="primary" size="sm" loading={createTableSaving}>
                  Create Table
                </Button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {/* Clone Database Modal */}
      {cloneDbOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
          onClick={() => !cloneSaving && setCloneDbOpen(false)}
        >
          <div
            className="w-full max-w-md rounded-xl border border-border bg-card p-5 shadow-2xl grid gap-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Copy size={16} className="text-brand" />
                <span className="text-sm font-semibold text-foreground">
                  Clone Database ({selectedDb})
                </span>
              </div>
              <button
                type="button"
                disabled={cloneSaving}
                onClick={() => setCloneDbOpen(false)}
                className="cursor-pointer rounded p-1 text-muted-foreground hover:text-foreground disabled:opacity-50"
              >
                <X size={16} />
              </button>
            </div>

            <form onSubmit={handleCloneDb} className="grid gap-4">
              <div className="grid gap-1">
                <label className="text-xs font-medium text-muted-foreground">Source database</label>
                <Input
                  value={selectedDb}
                  disabled
                  className="h-8 text-xs font-mono"
                />
              </div>
              <div className="grid gap-1">
                <label className="text-xs font-medium text-muted-foreground">Target database name</label>
                <Input
                  value={cloneTargetName}
                  onChange={(e) => setCloneTargetName(e.target.value)}
                  placeholder="e.g. app_staging"
                  className="h-8 text-xs font-mono"
                  autoFocus
                  required
                />
              </div>

              {cloneError ? <Alert variant="error">{cloneError}</Alert> : null}

              <div className="flex justify-end gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={cloneSaving}
                  onClick={() => setCloneDbOpen(false)}
                >
                  Cancel
                </Button>
                <Button type="submit" variant="primary" size="sm" loading={cloneSaving}>
                  Clone Database
                </Button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
}
