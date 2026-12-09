import { cookies } from "next/headers";
import { config } from "@/lib/config";
import { agentHeaders } from "@/lib/agent-headers";
import type {
  CreateSiteRequest,
  FleetNode,
  IssueSslRequest,
  KillProcessResponse,
  PhpVersionsResponse,
  ProcessListResponse,
  RebootResponse,
  Site,
  SiteListResponse,
  SystemInfo,
  Task,
  TaskListResponse,
  UpdateResponse,
} from "@/lib/types";

const REQUEST_TIMEOUT_MS = 8000;
const NODE_CACHE_TTL_MS = 15_000;

export const ACTIVE_NODE_COOKIE_NAME = "clouddeck_active_node";

interface PrimaryFleetNode extends FleetNode {
  token?: string;
}

interface AgentTarget {
  url: string;
  token: string;
}

interface NodeCacheEntry {
  expiresAt: number;
  nodes: Map<string, AgentTarget>;
}

let nodeCache: NodeCacheEntry | null = null;

export class AgentError extends Error {
  readonly status: number;
  readonly code?: string;

  constructor(status: number, message: string, code?: string) {
    super(message);
    this.name = "AgentError";
    this.status = status;
    this.code = code;
  }
}

interface TaskCreated {
  taskId: string;
}

interface AgentFetchInit {
  method?: string;
  body?: unknown;
}

function toAgentError(status: number, payload: unknown): AgentError {
  const fallback = `CloudDeck agent request failed with status ${status}`;
  if (payload && typeof payload === "object" && "error" in payload) {
    const { error } = payload as { error?: unknown };
    if (error && typeof error === "object") {
      const { code, message } = error as { code?: unknown; message?: unknown };
      return new AgentError(
        status,
        typeof message === "string" && message.length > 0 ? message : fallback,
        typeof code === "string" && code.length > 0 ? code : undefined,
      );
    }
  }
  return new AgentError(status, fallback);
}

function buildNodeUrl(host: string, port?: number): string {
  const trimmed = host.trim().replace(/\/+$/, "");
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      if (!parsed.port && port && port > 0 && port <= 65535) {
        parsed.port = String(port);
      }
      return parsed.toString().replace(/\/+$/, "");
    } catch {
      return trimmed;
    }
  }
  const effectivePort = port && port > 0 && port <= 65535 ? port : 9090;
  return `http://${trimmed}:${effectivePort}`;
}

async function getActiveNodeId(): Promise<string | null> {
  try {
    const cookieStore = await cookies();
    const raw = cookieStore.get(ACTIVE_NODE_COOKIE_NAME)?.value?.trim();
    return raw || null;
  } catch {
    return null;
  }
}

async function loadFleetNodeTargets(forceRefresh = false): Promise<Map<string, AgentTarget>> {
  const now = Date.now();
  if (!forceRefresh && nodeCache && nodeCache.expiresAt > now) {
    return nodeCache.nodes;
  }

  const res = await fetch(`${config.agentUrl}/v1/fleet/nodes`, {
    method: "GET",
    headers: agentHeaders(),
    cache: "no-store",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new AgentError(res.status, "Failed to load fleet nodes from primary agent");
  }

  const data = (await res.json()) as { nodes?: PrimaryFleetNode[] };
  const map = new Map<string, AgentTarget>();
  for (const node of data.nodes ?? []) {
    if (!node?.id || !node?.host) continue;
    map.set(node.id, {
      url: buildNodeUrl(node.host, node.port),
      token: typeof node.token === "string" && node.token.length > 0 ? node.token : config.agentToken,
    });
  }

  nodeCache = {
    expiresAt: now + NODE_CACHE_TTL_MS,
    nodes: map,
  };
  return map;
}

/**
 * Resolves the target agent base URL and auth token for the current request.
 * Routes to the active remote fleet node when `clouddeck_active_node` is set
 * and the path is not a `/v1/fleet/` management call; falls back to local `AGENT_URL`.
 */
export async function resolveAgentTarget(path: string): Promise<AgentTarget> {
  const fallback: AgentTarget = { url: config.agentUrl, token: config.agentToken };
  if (path.startsWith("/v1/fleet/")) {
    return fallback;
  }

  const activeNodeId = await getActiveNodeId();
  if (!activeNodeId || activeNodeId === "node_primary") {
    return fallback;
  }

  try {
    let nodes = await loadFleetNodeTargets(false);
    let target = nodes.get(activeNodeId);
    if (!target) {
      nodes = await loadFleetNodeTargets(true);
      target = nodes.get(activeNodeId);
    }
    return target ?? fallback;
  } catch {
    return fallback;
  }
}

export async function agentFetch<T>(path: string, init?: AgentFetchInit): Promise<T> {
  const hasBody = init?.body !== undefined;
  const target = await resolveAgentTarget(path);

  let res: Response;
  try {
    res = await fetch(target.url + path, {
      method: init?.method ?? "GET",
      headers: agentHeaders(hasBody ? "application/json" : undefined, target.token),
      body: hasBody ? JSON.stringify(init?.body) : undefined,
      cache: "no-store",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch {
    throw new AgentError(502, "CloudDeck agent is unreachable");
  }

  const text = await res.text();
  let payload: unknown = null;
  try {
    payload = text ? JSON.parse(text) : null;
  } catch {
    payload = null; // non-JSON body; the status decides how it is reported
  }

  if (!res.ok) {
    throw toAgentError(res.status, payload);
  }
  if (payload === null) {
    throw new AgentError(502, "CloudDeck agent returned an invalid response");
  }
  return payload as T;
}

export function getSystem(): Promise<SystemInfo> {
  return agentFetch<SystemInfo>("/v1/system");
}

export function getProcesses(sort: "cpu" | "mem" = "cpu"): Promise<ProcessListResponse> {
  return agentFetch<ProcessListResponse>(`/v1/processes?sort=${sort}`);
}

export function killProcess(pid: number): Promise<KillProcessResponse> {
  return agentFetch<KillProcessResponse>(`/v1/processes/${pid}/kill`, { method: "POST" });
}

export function rebootServer(): Promise<RebootResponse> {
  return agentFetch<RebootResponse>("/v1/system/reboot", { method: "POST" });
}

export function startUpdate(version: string): Promise<UpdateResponse> {
  return agentFetch<UpdateResponse>("/v1/update", { method: "POST", body: { version } });
}

export function getPhpVersions(): Promise<PhpVersionsResponse> {
  return agentFetch<PhpVersionsResponse>("/v1/php/versions");
}

export function listSites(): Promise<SiteListResponse> {
  return agentFetch<SiteListResponse>("/v1/sites");
}

export function getSite(domain: string): Promise<Site> {
  return agentFetch<Site>(`/v1/sites/${encodeURIComponent(domain)}`);
}

export function createSite(body: CreateSiteRequest): Promise<TaskCreated> {
  return agentFetch<TaskCreated>("/v1/sites", { method: "POST", body });
}

export function deleteSite(domain: string): Promise<TaskCreated> {
  return agentFetch<TaskCreated>(`/v1/sites/${encodeURIComponent(domain)}`, { method: "DELETE" });
}

export function issueSsl(domain: string, body: IssueSslRequest): Promise<TaskCreated> {
  return agentFetch<TaskCreated>(`/v1/sites/${encodeURIComponent(domain)}/ssl`, {
    method: "POST",
    body,
  });
}

export function listTasks(): Promise<TaskListResponse> {
  return agentFetch<TaskListResponse>("/v1/tasks");
}

export function getTask(id: string): Promise<Task> {
  return agentFetch<Task>(`/v1/tasks/${encodeURIComponent(id)}`);
}
