"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import type {
  MySQLDatabase,
  MySQLListDatabasesResponse,
  MySQLListUsersResponse,
  MySQLStatus,
  MySQLUser,
  PmaStatusResponse,
} from "@/lib/types";
import { apiFetch } from "@/components/api";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button, buttonClass } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/page-header";
import { DatabasesCard } from "@/components/databases/databases-card";
import { UsersCard } from "@/components/databases/users-card";
import { PostgresCard } from "@/components/databases/postgres-card";
import { RedisCard } from "@/components/databases/redis-card";
import { Code2, Database, Zap } from "lucide-react";
import { PmaCard } from "./pma-card";
import { RemoteMysqlCard } from "./remote-mysql-card";
import { S3BackupCard } from "@/components/databases/s3-backup-card";

type LoadState = "loading" | "ready" | "error";

export default function DatabasesPage() {
  const [engine, setEngine] = useState<"mysql" | "postgres" | "redis">("mysql");
  const [status, setStatus] = useState<MySQLStatus | null>(null);
  const [databases, setDatabases] = useState<MySQLDatabase[] | null>(null);
  const [users, setUsers] = useState<MySQLUser[] | null>(null);
  const [pmaStatus, setPmaStatus] = useState<PmaStatusResponse | null>(null);
  const [databasesError, setDatabasesError] = useState<string | null>(null);
  const [usersError, setUsersError] = useState<string | null>(null);
  const [state, setState] = useState<LoadState>("loading");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const load = useCallback(async (options?: { silent?: boolean }) => {
    if (!options?.silent) setState("loading");
    setErrorMessage(null);

    let statusVal: MySQLStatus | null = null;
    try {
      statusVal = await apiFetch<MySQLStatus>("/api/mysql/status");
      setStatus(statusVal);
    } catch (err) {
      setState("error");
      setErrorMessage(
        err instanceof Error
          ? err.message
          : "Cannot reach the CloudDeck agent",
      );
      return;
    }

    if (!statusVal || !statusVal.available) {
      setDatabases([]);
      setUsers([]);
      setDatabasesError(null);
      setUsersError(null);
      try {
        const pma = await apiFetch<PmaStatusResponse>("/api/phpmyadmin/status");
        setPmaStatus(pma);
      } catch {}
      setState("ready");
      return;
    }

    const [databasesResult, usersResult, pmaResult] = await Promise.allSettled([
      apiFetch<MySQLListDatabasesResponse>("/api/mysql/databases"),
      apiFetch<MySQLListUsersResponse>("/api/mysql/users"),
      apiFetch<PmaStatusResponse>("/api/phpmyadmin/status"),
    ]);

    if (pmaResult.status === "fulfilled") {
      setPmaStatus(pmaResult.value);
    }

    if (databasesResult.status === "fulfilled") {
      setDatabases(databasesResult.value.databases);
      setDatabasesError(null);
    } else {
      setDatabasesError(
        databasesResult.reason instanceof Error
          ? databasesResult.reason.message
          : "Failed to load databases",
      );
    }

    if (usersResult.status === "fulfilled") {
      setUsers(usersResult.value.users);
      setUsersError(null);
    } else {
      setUsersError(
        usersResult.reason instanceof Error ? usersResult.reason.message : "Failed to load users",
      );
    }

    setState("ready");
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const refresh = useCallback(() => {
    void load({ silent: true });
  }, [load]);

  const available = status?.available === true;

  return (
    <>
      <PageHeader
        title="Databases"
        description="MariaDB/MySQL and PostgreSQL relational databases and users on this server."
        actions={
          <div className="flex items-center gap-2">
            {status?.available ? (
              <Badge variant="green">{status.version ? status.version : "Connected"}</Badge>
            ) : null}
            {engine !== "redis" ? (
              <Link
                href={`/databases/studio?engine=${engine}`}
                className={buttonClass("primary", "sm")}
              >
                <Code2 size={14} aria-hidden="true" />
                Database Studio
              </Link>
            ) : null}
          </div>
        }
      />

      <div className="mb-6 flex gap-2 border-b border-border pb-3">
        <button
          type="button"
          onClick={() => setEngine("mysql")}
          className={`flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg transition-colors cursor-pointer ${
            engine === "mysql"
              ? "bg-[#235361] text-white shadow-sm"
              : "text-muted-foreground hover:bg-muted/30 hover:text-foreground"
          }`}
        >
          <Database size={15} />
          MariaDB / MySQL
        </button>
        <button
          type="button"
          onClick={() => setEngine("postgres")}
          className={`flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg transition-colors cursor-pointer ${
            engine === "postgres"
              ? "bg-[#235361] text-white shadow-sm"
              : "text-muted-foreground hover:bg-muted/30 hover:text-foreground"
          }`}
        >
          <Database size={15} />
          PostgreSQL
        </button>
        <button
          type="button"
          onClick={() => setEngine("redis")}
          className={`flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg transition-colors cursor-pointer ${
            engine === "redis"
              ? "bg-[#235361] text-white shadow-sm"
              : "text-muted-foreground hover:bg-muted/30 hover:text-foreground"
          }`}
        >
          <Zap size={15} />
          Redis (Server-Wide)
        </button>
      </div>

      {engine === "postgres" ? (
        <PostgresCard />
      ) : engine === "redis" ? (
        <RedisCard />
      ) : (
        <>

      {state === "error" ? (
        <Alert variant="error" className="mb-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span>{errorMessage ?? "Cannot reach the CloudDeck agent"}</span>
            <Button variant="secondary" size="sm" onClick={() => void load()}>
              Retry
            </Button>
          </div>
        </Alert>
      ) : null}

      {state === "ready" && status && !status.available ? (
        <Alert variant="info" className="mb-6">
          <p>The agent cannot reach MariaDB/MySQL.</p>
          <p className="mt-1">
            Database and user management is disabled. Make sure the database server is running, and
            check the agent configuration: the client binary path (
            <code className="rounded bg-background/60 px-1 py-0.5 font-mono text-xs text-foreground">
              AGENT_MYSQL_BIN
            </code>
            ) and the root credentials (
            <code className="rounded bg-background/60 px-1 py-0.5 font-mono text-xs text-foreground">
              AGENT_MYSQL_ROOT_USER
            </code>{" "}
            /{" "}
            <code className="rounded bg-background/60 px-1 py-0.5 font-mono text-xs text-foreground">
              AGENT_MYSQL_ROOT_PASSWORD
            </code>
            ) may need to be configured.
          </p>
        </Alert>
      ) : null}

      {state === "loading" ? (
        <div className="space-y-6">
          <Card className="p-5">
            <div className="grid gap-3">
              <Skeleton className="h-8" />
              <Skeleton className="h-8" />
              <Skeleton className="h-8" />
            </div>
          </Card>
          <Card className="p-5">
            <div className="grid gap-3">
              <Skeleton className="h-8" />
              <Skeleton className="h-8" />
              <Skeleton className="h-8" />
            </div>
          </Card>
        </div>
      ) : null}

      {state === "ready" ? (
        <div className="space-y-6">
          <DatabasesCard
            databases={databases}
            error={databasesError}
            disabled={!available}
            onRefresh={refresh}
            pmaInstalled={Boolean(pmaStatus?.installed)}
          />
          <UsersCard
            users={users}
            databases={databases}
            error={usersError}
            disabled={!available}
            onRefresh={refresh}
          />
          {pmaStatus && (!pmaStatus.installed || !pmaStatus.reachable) ? <PmaCard onInstalled={refresh} /> : null}
          <RemoteMysqlCard available={available} />
          <S3BackupCard databases={databases} />
        </div>
      ) : null}
      </>
      )}
    </>
  );
}
