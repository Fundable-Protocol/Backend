import { afterEach, describe, expect, test, vi } from "vitest";
import {
  type HealthResponseBody,
  IndexerMetrics,
  type IndexerMetricsSnapshot,
  type StatusServerHandle,
  createStatusServer,
  startStatusServer,
} from "./index.js";

describe("IndexerMetrics", () => {
  test("tracks counters, monotonic ledgers, lag, and formats Prometheus output", () => {
    let currentMs = 1_700_000_000_000;
    const metrics = new IndexerMetrics({ now: () => currentMs });

    // Before any poll or ledger observation, nullable gauges omit sample lines.
    const initialProm = metrics.toPrometheus();
    expect(initialProm).toContain("indexer_events_processed_total 0");
    expect(initialProm).toContain("indexer_retries_total 0");
    expect(initialProm).not.toMatch(/^indexer_latest_indexed_ledger /m);
    expect(initialProm).not.toMatch(/^indexer_ledger_lag /m);

    currentMs += 10_000;
    metrics.recordEventProcessed(5);
    metrics.recordRetry(2);
    metrics.recordPollSuccess(1020);
    // Older ledger should not regress latestIndexedLedger.
    metrics.recordLedgerIndexed(1010);
    metrics.setLatestChainLedger(1025);

    const snapshot = metrics.getSnapshot();
    expect(snapshot).toEqual({
      eventsProcessed: 5,
      retries: 2,
      latestIndexedLedger: 1020,
      latestChainLedger: 1025,
      ledgerLag: 5,
      lastPollTimestampMs: 1_700_000_010_000,
      lastPollTimestamp: new Date(1_700_000_010_000).toISOString(),
      uptimeSeconds: 10,
    });

    const prom = metrics.toPrometheus();
    expect(prom).toContain("indexer_events_processed_total 5");
    expect(prom).toContain("indexer_retries_total 2");
    expect(prom).toContain("indexer_latest_indexed_ledger 1020");
    expect(prom).toContain("indexer_latest_chain_ledger 1025");
    expect(prom).toContain("indexer_ledger_lag 5");
    expect(prom).toContain("indexer_last_poll_timestamp_seconds 1700000010");
    expect(prom).toContain("indexer_uptime_seconds 10");
  });
});

describe("status HTTP server", () => {
  const handles: StatusServerHandle[] = [];

  afterEach(async () => {
    await Promise.all(handles.splice(0).map((handle) => handle.stop()));
  });

  async function bootServer(
    options: Parameters<typeof startStatusServer>[0],
  ): Promise<StatusServerHandle> {
    const handle = await startStatusServer({
      host: "127.0.0.1",
      port: 0,
      ...options,
    });
    handles.push(handle);
    return handle;
  }

  test("GET /health returns 200 when DB, RPC, and poller are healthy", async () => {
    let currentMs = 1_700_000_000_000;
    const metrics = new IndexerMetrics({ now: () => currentMs });
    metrics.recordEventProcessed(12);
    metrics.recordRetry(1);
    currentMs += 2_000;
    metrics.recordPollSuccess(500);
    currentMs += 3_000;

    const handle = await bootServer({
      metrics,
      now: () => currentMs,
      maxPollStalenessMs: 10_000,
      checkDatabase: async () => true,
      checkRpc: async () => ({ healthy: true, latestLedger: 504 }),
    });

    const response = await fetch(`${handle.url}/health`);
    expect(response.status).toBe(200);
    const body = (await response.json()) as HealthResponseBody;

    expect(body.status).toBe("healthy");
    expect(body.lastPollTimestamp).toBe(new Date(1_700_000_002_000).toISOString());
    expect(body.latestIndexedLedger).toBe(500);
    expect(body.latestChainLedger).toBe(504);
    expect(body.ledgerLag).toBe(4);
    expect(body.checks.database).toEqual({ status: "up" });
    expect(body.checks.rpc).toEqual({ status: "up", latestLedger: 504 });
    expect(body.checks.poller).toEqual({
      status: "up",
      lastPollAgeMs: 3_000,
      maxPollStalenessMs: 10_000,
    });
  });

  test("GET /health returns 503 when the poller is stale", async () => {
    let currentMs = 1_700_000_000_000;
    const metrics = new IndexerMetrics({ now: () => currentMs });
    metrics.recordPollSuccess(100);
    currentMs += 25_000;

    const handle = await bootServer({
      metrics,
      now: () => currentMs,
      maxPollStalenessMs: 10_000,
      checkDatabase: async () => true,
      checkRpc: async () => true,
    });

    const response = await fetch(`${handle.url}/health`);
    expect(response.status).toBe(503);
    const body = (await response.json()) as HealthResponseBody;

    expect(body.status).toBe("unhealthy");
    expect(body.checks.database).toEqual({ status: "up" });
    expect(body.checks.rpc).toEqual({ status: "up" });
    expect(body.checks.poller.status).toBe("stale");
    expect(body.checks.poller.lastPollAgeMs).toBe(25_000);
    expect(body.checks.poller.error).toContain("25000ms ago");
  });

  test("GET /health returns 503 when no poll completed within startup grace window", async () => {
    let currentMs = 1_700_000_000_000;
    const metrics = new IndexerMetrics({ now: () => currentMs });
    currentMs += 15_000;

    const handle = await bootServer({
      metrics,
      now: () => currentMs,
      maxPollStalenessMs: 10_000,
      checkDatabase: async () => true,
    });

    const response = await fetch(`${handle.url}/health`);
    expect(response.status).toBe(503);
    const body = (await response.json()) as HealthResponseBody;

    expect(body.status).toBe("unhealthy");
    expect(body.checks.poller.status).toBe("stale");
    expect(body.checks.poller.lastPollAgeMs).toBeNull();
    expect(body.checks.poller.error).toContain("no successful poll");
  });

  test("GET /health returns 503 when database is disconnected", async () => {
    const metrics = new IndexerMetrics();
    metrics.recordPollSuccess(200);

    const handle = await bootServer({
      metrics,
      checkDatabase: async () => {
        throw new Error("connection refused");
      },
      checkRpc: async () => true,
    });

    const response = await fetch(`${handle.url}/health`);
    expect(response.status).toBe(503);
    const body = (await response.json()) as HealthResponseBody;

    expect(body.status).toBe("unhealthy");
    expect(body.checks.database).toEqual({ status: "down", error: "connection refused" });
    expect(body.checks.rpc).toEqual({ status: "up" });
    expect(body.checks.poller.status).toBe("up");
  });

  test("GET /health returns 503 when RPC check fails or times out", async () => {
    const metrics = new IndexerMetrics();
    metrics.recordPollSuccess(200);

    const handle = await bootServer({
      metrics,
      checkTimeoutMs: 30,
      checkDatabase: async () => ({ healthy: true }),
      checkRpc: () =>
        new Promise((resolve) => {
          const timer = setTimeout(() => resolve({ healthy: true }), 200);
          timer.unref();
        }),
    });

    const response = await fetch(`${handle.url}/health`);
    expect(response.status).toBe(503);
    const body = (await response.json()) as HealthResponseBody;

    expect(body.status).toBe("unhealthy");
    expect(body.checks.rpc.status).toBe("down");
    expect(body.checks.rpc.error).toContain("timed out");
  });

  test("GET /metrics returns Prometheus text by default and JSON when requested", async () => {
    const metrics = new IndexerMetrics();
    metrics.recordEventProcessed(7);
    metrics.recordRetry(3);
    metrics.recordPollSuccess(900);
    metrics.setLatestChainLedger(902);

    const handle = await bootServer({ metrics });

    const promRes = await fetch(`${handle.url}/metrics`);
    expect(promRes.status).toBe(200);
    expect(promRes.headers.get("content-type")).toContain("text/plain");
    const promText = await promRes.text();
    expect(promText).toContain("indexer_events_processed_total 7");
    expect(promText).toContain("indexer_retries_total 3");
    expect(promText).toContain("indexer_latest_indexed_ledger 900");
    expect(promText).toContain("indexer_ledger_lag 2");

    const jsonQueryRes = await fetch(`${handle.url}/metrics?format=json`);
    expect(jsonQueryRes.status).toBe(200);
    expect(jsonQueryRes.headers.get("content-type")).toContain("application/json");
    const jsonBody = (await jsonQueryRes.json()) as IndexerMetricsSnapshot;
    expect(jsonBody.eventsProcessed).toBe(7);
    expect(jsonBody.retries).toBe(3);
    expect(jsonBody.latestIndexedLedger).toBe(900);
    expect(jsonBody.ledgerLag).toBe(2);

    const jsonAcceptRes = await fetch(`${handle.url}/metrics`, {
      headers: { Accept: "application/json" },
    });
    expect(jsonAcceptRes.status).toBe(200);
    expect(jsonAcceptRes.headers.get("content-type")).toContain("application/json");
  });

  test("returns 404 for unknown routes and 405 for unsupported methods", async () => {
    const handle = await bootServer({ metrics: new IndexerMetrics() });

    const notFound = await fetch(`${handle.url}/graphql`);
    expect(notFound.status).toBe(404);

    const methodNotAllowed = await fetch(`${handle.url}/health`, { method: "POST" });
    expect(methodNotAllowed.status).toBe(405);
    expect(methodNotAllowed.headers.get("allow")).toBe("GET");
  });

  test("supports idempotent start and graceful stop", async () => {
    const closeSpy = vi.fn();
    const handle = createStatusServer({
      host: "127.0.0.1",
      port: 0,
      metrics: new IndexerMetrics(),
    });
    handle.server.once("close", closeSpy);

    await Promise.all([handle.start(), handle.start()]);
    expect(handle.port).toBeGreaterThan(0);
    expect(handle.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);

    const ok = await fetch(`${handle.url}/health`);
    expect(ok.status).toBe(200);

    await Promise.all([handle.stop(), handle.stop()]);
    expect(closeSpy).toHaveBeenCalledTimes(1);
    await expect(fetch(`${handle.url}/health`)).rejects.toThrow();
  });
});
