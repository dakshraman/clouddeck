"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  Code2,
  Copy,
  Database,
  Download,
  History,
  KeyRound,
  Layers,
  Play,
  RefreshCw,
  Search,
  Table2,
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

type StudioEngine = "mysql" | "postgres";
type StudioTab = "browse" | "structure" | "sql";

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

export function DatabaseStudioView() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const initialEngine: StudioEngine =
    searchParams.get("engine") === "postgres" ? "postgres" : "mysql";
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

  // Cell inspector modal
  const [inspectedCell, setInspectedCell] = useState<{ column: string; value: string | null } | null>(null);
  const [copiedNotice, setCopiedNotice] = useState<string | null>(null);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(HISTORY_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as unknown;
        if (Array.isArray(parsed)) {
          setHistory(parsed.filter((x): x is string => typeof x === "string").slice(0, 15));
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
    if (tab === "browse") void loadRows();
    else if (tab === "structure") void loadSchema();
  }, [tab, loadRows, loadSchema]);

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
          </div>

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
        </div>
      </div>

      {tablesError ? <Alert variant="error">{tablesError}</Alert> : null}

      {/* Main Split Workspace */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[260px_minmax(0,1fr)] items-start">
        {/* Left Table Explorer */}
        <Card className="overflow-hidden">
          <CardHeader className="py-3 px-4">
            <div className="flex items-center justify-between w-full">
              <CardTitle className="text-sm">Tables</CardTitle>
              <Badge variant="neutral" className="text-[11px] font-mono">
                {tables.length}
              </Badge>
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
                        </tr>
                      </thead>
                      <tbody>
                        {browseResult.rows.length === 0 ? (
                          <tr>
                            <td
                              colSpan={Math.max(1, browseResult.columns.length)}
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
                                    onClick={() => setInspectedCell({ column: col, value: val })}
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
              {schemaLoading ? (
                <div className="grid gap-2">
                  <Skeleton className="h-8" />
                  <Skeleton className="h-8" />
                  <Skeleton className="h-8" />
                </div>
              ) : !selectedTable ? (
                <div className="py-12 text-center text-sm text-muted-foreground">
                  Select a table from the explorer to inspect columns and indexes.
                </div>
              ) : schemaData ? (
                <>
                  <div className="grid gap-2">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                      Columns ({schemaData.columns.length})
                    </h3>
                    <div className="overflow-x-auto rounded-lg border border-border">
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="bg-muted/30 text-muted-foreground">
                            <th className="px-3.5 py-2 text-left font-medium">Column</th>
                            <th className="px-3.5 py-2 text-left font-medium">Type</th>
                            <th className="px-3.5 py-2 text-left font-medium">Nullable</th>
                            <th className="px-3.5 py-2 text-left font-medium">Default</th>
                            <th className="px-3.5 py-2 text-left font-medium">Key / Extra</th>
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
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  <div className="grid gap-2">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                      Indexes ({schemaData.indexes.length})
                    </h3>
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
    </div>
  );
}
