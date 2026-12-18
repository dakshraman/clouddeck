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
import { toast } from "@/components/ui/toaster";
import { Badge } from "@/components/ui/badge";
import { Button, buttonClass } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { DatabasesCard } from "@/components/databases/databases-card";
import { UsersCard } from "@/components/databases/users-card";
import { PostgresCard } from "@/components/databases/postgres-card";
import { RedisCard } from "@/components/databases/redis-card";
import { Code2, Database, Zap } from "lucide-react";
import { PmaCard } from "./pma-card";
import { RemoteMysqlCard } from "./remote-mysql-card";
import { S3BackupCard } from "@/components/databases/s3-backup-card";
import { SlowQueriesCard } from "@/components/databases/slow-queries-card";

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
      toast.dismiss("mysql-agent-error");
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : "Cannot reach the CloudDeck agent";
      setState("error");
      setErrorMessage(msg);
      toast.error("Cannot reach the CloudDeck agent", {
        id: "mysql-agent-error",
        description: msg,
        action: { label: "Retry", onClick: () => void load() },
      });
      return;
    }

    if (!statusVal || !statusVal.available) {
      setDatabases([]);
      setUsers([]);
      setDatabasesError(null);
      setUsersError(null);
      toast.info("MariaDB/MySQL is unavailable", {
        id: "mysql-unavailable",
        description:
          "Database and user management is disabled. Check that the database server is running and agent credentials are configured.",
      });
      try {
        const pma = await apiFetch<PmaStatusResponse>("/api/phpmyadmin/status");
        setPmaStatus(pma);
      } catch {}
      setState("ready");
      return;
    }
    toast.dismiss("mysql-unavailable");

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
          Redis (server-wide)
        </button>
      </div>

      {engine === "postgres" ? (
        <PostgresCard />
      ) : engine === "redis" ? (
        <RedisCard />
      ) : (
        <>
          {state === "error" ? (
            <EmptyState
              icon={Database}
              title="Cannot reach the CloudDeck agent"
              description={errorMessage ?? "Unable to check MariaDB/MySQL status."}
              action={
                <Button variant="secondary" size="md" onClick={() => void load()}>
                  Retry
                </Button>
              }
            />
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
          <SlowQueriesCard />
        </div>
      ) : null}
      </>
      )}
    </>
  );
}
