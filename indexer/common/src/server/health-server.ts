import { type IncomingMessage, type Server, type ServerResponse, createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { DEFAULT_INDEXER_PORT } from "../config/env.js";
import type { IndexerMetrics } from "./metrics.js";

const DEFAULT_HOST = "0.0.0.0";
const DEFAULT_MAX_POLL_STALENESS_MS = 30_000;
const DEFAULT_CHECK_TIMEOUT_MS = 5_000;
const DEFAULT_SHUTDOWN_TIMEOUT_MS = 5_000;
const PROMETHEUS_CONTENT_TYPE = "text/plain; version=0.0.4; charset=utf-8";
const JSON_CONTENT_TYPE = "application/json; charset=utf-8";

export interface DependencyCheckResult {
  healthy: boolean;
  error?: string;
}

export interface RpcCheckResult extends DependencyCheckResult {
  latestLedger?: number;
}

export type HealthCheckStatus = "up" | "down" | "stale" | "unknown";

export interface DependencyHealthPayload {
  status: "up" | "down" | "unknown";
  error?: string;
  latestLedger?: number;
}

export interface PollerHealthPayload {
  status: "up" | "stale";
  lastPollAgeMs: number | null;
  maxPollStalenessMs: number;
  error?: string;
}

export interface HealthResponseBody {
  status: "healthy" | "unhealthy";
  timestamp: string;
  uptimeSeconds: number;
  lastPollTimestamp: string | null;
  latestIndexedLedger: number | null;
  latestChainLedger: number | null;
  ledgerLag: number | null;
  checks: {
    database: DependencyHealthPayload;
    rpc: DependencyHealthPayload;
    poller: PollerHealthPayload;
  };
}

export interface StatusServerOptions {
  /** TCP port to bind. Defaults to `DEFAULT_INDEXER_PORT` (`4000`). Use `0` for an ephemeral port. */
  port?: number;
  /** Host interface to bind. Defaults to `0.0.0.0`. */
  host?: string;
  /** Metrics tracker exposed on `/metrics` and used for `/health` poll/lag reporting. */
  metrics: IndexerMetrics;
  /** Optional database connectivity check (e.g., `SELECT 1`). */
  checkDatabase?: () => Promise<boolean | DependencyCheckResult>;
  /** Optional Soroban RPC connectivity check; may include `latestLedger` for lag calculation. */
  checkRpc?: () => Promise<boolean | RpcCheckResult>;
  /** Maximum age in ms since the last poll (or startup) before reporting stale (503). */
  maxPollStalenessMs?: number;
  /** Timeout in ms applied to each dependency check. Defaults to `5000`. */
  checkTimeoutMs?: number;
  /** Timeout in ms before forcing open keep-alive connections closed on shutdown. Defaults to `5000`. */
  shutdownTimeoutMs?: number;
  /** Clock override for deterministic testing (defaults to `Date.now`). */
  now?: () => number;
}

export interface StatusServerHandle {
  /** Underlying Node.js HTTP server instance. */
  readonly server: Server;
  /** Resolved listening port (populated after `start()`). */
  readonly port: number;
  /** Resolved listening host (populated after `start()`). */
  readonly host: string;
  /** Base HTTP URL (populated after `start()`). */
  readonly url: string;
  /** Bind and start accepting connections (idempotent). */
  start(): Promise<void>;
  /** Gracefully stop accepting connections and close the server (idempotent). */
  stop(): Promise<void>;
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`${label} check timed out after ${timeoutMs}ms`));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

async function runDatabaseCheck(
  checkDatabase: StatusServerOptions["checkDatabase"],
  timeoutMs: number,
): Promise<DependencyHealthPayload> {
  if (!checkDatabase) {
    return { status: "unknown" };
  }
  try {
    const result = await withTimeout(checkDatabase(), timeoutMs, "database");
    if (typeof result === "boolean") {
      return result ? { status: "up" } : { status: "down", error: "database check failed" };
    }
    if (result.healthy) {
      return { status: "up" };
    }
    return {
      status: "down",
      ...(result.error !== undefined
        ? { error: result.error }
        : { error: "database check failed" }),
    };
  } catch (error) {
    return { status: "down", error: getErrorMessage(error) };
  }
}

async function runRpcCheck(
  checkRpc: StatusServerOptions["checkRpc"],
  metrics: IndexerMetrics,
  timeoutMs: number,
): Promise<DependencyHealthPayload> {
  if (!checkRpc) {
    return { status: "unknown" };
  }
  try {
    const result = await withTimeout(checkRpc(), timeoutMs, "rpc");
    if (typeof result === "boolean") {
      return result ? { status: "up" } : { status: "down", error: "rpc check failed" };
    }
    if (result.latestLedger !== undefined) {
      metrics.setLatestChainLedger(result.latestLedger);
    }
    if (result.healthy) {
      return {
        status: "up",
        ...(result.latestLedger !== undefined ? { latestLedger: result.latestLedger } : {}),
      };
    }
    return {
      status: "down",
      ...(result.error !== undefined ? { error: result.error } : { error: "rpc check failed" }),
      ...(result.latestLedger !== undefined ? { latestLedger: result.latestLedger } : {}),
    };
  } catch (error) {
    return { status: "down", error: getErrorMessage(error) };
  }
}

function sendJson(res: ServerResponse, statusCode: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(statusCode, {
    "Content-Type": JSON_CONTENT_TYPE,
    "Content-Length": Buffer.byteLength(payload),
  });
  res.end(payload);
}

function shouldReturnJsonMetrics(req: IncomingMessage, url: URL): boolean {
  const format = url.searchParams.get("format")?.toLowerCase();
  if (format === "json") {
    return true;
  }
  if (format === "prometheus" || format === "text") {
    return false;
  }
  const accept = req.headers.accept?.toLowerCase() ?? "";
  return accept.includes("application/json") && !accept.includes("text/plain");
}

function formatHostForUrl(host: string): string {
  if (host === "0.0.0.0") {
    return "127.0.0.1";
  }
  if (host === "::") {
    return "[::1]";
  }
  return host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
}

/**
 * Evaluates current indexer health without binding a socket.
 */
export async function evaluateIndexerHealth(
  options: Pick<
    StatusServerOptions,
    "metrics" | "checkDatabase" | "checkRpc" | "maxPollStalenessMs" | "checkTimeoutMs" | "now"
  >,
): Promise<{ statusCode: 200 | 503; body: HealthResponseBody }> {
  const now = options.now ?? Date.now;
  const maxPollStalenessMs = options.maxPollStalenessMs ?? DEFAULT_MAX_POLL_STALENESS_MS;
  const checkTimeoutMs = options.checkTimeoutMs ?? DEFAULT_CHECK_TIMEOUT_MS;

  const [database, rpc] = await Promise.all([
    runDatabaseCheck(options.checkDatabase, checkTimeoutMs),
    runRpcCheck(options.checkRpc, options.metrics, checkTimeoutMs),
  ]);

  const currentMs = now();
  const snapshot = options.metrics.getSnapshot();
  const lastPollAgeMs =
    snapshot.lastPollTimestampMs !== null
      ? Math.max(0, currentMs - snapshot.lastPollTimestampMs)
      : null;
  const referenceAgeMs =
    lastPollAgeMs !== null
      ? lastPollAgeMs
      : Math.max(0, currentMs - options.metrics.getStartedAtMs());
  const isStale = referenceAgeMs > maxPollStalenessMs;

  const poller: PollerHealthPayload = isStale
    ? {
        status: "stale",
        lastPollAgeMs,
        maxPollStalenessMs,
        error:
          lastPollAgeMs === null
            ? `no successful poll within ${maxPollStalenessMs}ms of startup`
            : `last poll was ${lastPollAgeMs}ms ago (max ${maxPollStalenessMs}ms)`,
      }
    : {
        status: "up",
        lastPollAgeMs,
        maxPollStalenessMs,
      };

  const healthy = database.status !== "down" && rpc.status !== "down" && poller.status === "up";
  const body: HealthResponseBody = {
    status: healthy ? "healthy" : "unhealthy",
    timestamp: new Date(currentMs).toISOString(),
    uptimeSeconds: snapshot.uptimeSeconds,
    lastPollTimestamp: snapshot.lastPollTimestamp,
    latestIndexedLedger: snapshot.latestIndexedLedger,
    latestChainLedger: snapshot.latestChainLedger,
    ledgerLag: snapshot.ledgerLag,
    checks: {
      database,
      rpc,
      poller,
    },
  };

  return {
    statusCode: healthy ? 200 : 503,
    body,
  };
}

/**
 * Creates a lightweight HTTP status server exposing `GET /health` and `GET /metrics`.
 */
export function createStatusServer(options: StatusServerOptions): StatusServerHandle {
  const configuredPort = options.port ?? DEFAULT_INDEXER_PORT;
  const configuredHost = options.host ?? DEFAULT_HOST;
  const shutdownTimeoutMs = options.shutdownTimeoutMs ?? DEFAULT_SHUTDOWN_TIMEOUT_MS;

  let resolvedPort = configuredPort;
  let resolvedHost = configuredHost;
  let startPromise: Promise<void> | null = null;
  let stopPromise: Promise<void> | null = null;

  const server = createServer((req, res) => {
    const requestUrl = new URL(req.url ?? "/", "http://localhost");
    const pathname = requestUrl.pathname;

    if (pathname !== "/health" && pathname !== "/metrics") {
      sendJson(res, 404, { error: "Not found" });
      return;
    }

    if (req.method !== "GET") {
      res.writeHead(405, {
        Allow: "GET",
        "Content-Type": JSON_CONTENT_TYPE,
      });
      res.end(JSON.stringify({ error: "Method not allowed" }));
      return;
    }

    if (pathname === "/metrics") {
      if (shouldReturnJsonMetrics(req, requestUrl)) {
        sendJson(res, 200, options.metrics.toJSON());
        return;
      }
      const payload = options.metrics.toPrometheus();
      res.writeHead(200, {
        "Content-Type": PROMETHEUS_CONTENT_TYPE,
        "Content-Length": Buffer.byteLength(payload),
      });
      res.end(payload);
      return;
    }

    evaluateIndexerHealth(options)
      .then(({ statusCode, body }) => {
        sendJson(res, statusCode, body);
      })
      .catch((error: unknown) => {
        sendJson(res, 503, {
          status: "unhealthy",
          error: getErrorMessage(error),
        });
      });
  });

  const start = (): Promise<void> => {
    if (server.listening) {
      return Promise.resolve();
    }
    if (startPromise !== null) {
      return startPromise;
    }

    stopPromise = null;
    startPromise = new Promise<void>((resolve, reject) => {
      const onError = (error: Error) => {
        server.off("listening", onListening);
        startPromise = null;
        reject(error);
      };

      const onListening = () => {
        server.off("error", onError);
        const address = server.address() as AddressInfo | null;
        if (address !== null) {
          resolvedPort = address.port;
          resolvedHost = address.address;
        }
        resolve();
      };

      server.once("error", onError);
      server.once("listening", onListening);
      server.listen(configuredPort, configuredHost);
    });

    return startPromise;
  };

  const stop = (): Promise<void> => {
    if (!server.listening && startPromise === null) {
      return Promise.resolve();
    }
    if (stopPromise !== null) {
      return stopPromise;
    }

    stopPromise = new Promise<void>((resolve, reject) => {
      let forceTimer: ReturnType<typeof setTimeout> | undefined;

      const clearForceTimer = () => {
        if (forceTimer !== undefined) {
          clearTimeout(forceTimer);
          forceTimer = undefined;
        }
      };

      if (typeof server.closeIdleConnections === "function") {
        server.closeIdleConnections();
      }

      if (typeof server.closeAllConnections === "function") {
        forceTimer = setTimeout(() => {
          server.closeAllConnections();
        }, shutdownTimeoutMs);
        forceTimer.unref();
      }

      server.close((error) => {
        clearForceTimer();
        startPromise = null;
        if (error) {
          reject(error);
          return;
        }
        resolve();
      });
    });

    return stopPromise;
  };

  return {
    server,
    get port() {
      return resolvedPort;
    },
    get host() {
      return resolvedHost;
    },
    get url() {
      return `http://${formatHostForUrl(resolvedHost)}:${resolvedPort}`;
    },
    start,
    stop,
  };
}

/**
 * Convenience helper that creates and immediately starts the status HTTP server.
 */
export async function startStatusServer(options: StatusServerOptions): Promise<StatusServerHandle> {
  const handle = createStatusServer(options);
  await handle.start();
  return handle;
}
