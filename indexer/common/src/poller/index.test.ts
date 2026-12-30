import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HandlerFailedError, HandlerRegistry } from "../handlers/registry.js";
import type { SorobanEventInput } from "../handlers/types.js";
import { createLogger } from "../logger/index.js";
import { IndexerMetrics } from "../server/metrics.js";
import { SorobanPoller } from "./index.js";

describe("SorobanPoller", () => {
  it("waits for an in-flight ledger range to finish and prevents new ranges after stop()", async () => {
    const poller = new SorobanPoller();
    let resolveFetch!: (events: string[]) => void;

    const fetchRange1 = vi.fn(
      () =>
        new Promise<string[]>((resolve) => {
          resolveFetch = resolve;
        }),
    );
    const processEvent = vi.fn().mockResolvedValue(undefined);
    const updateCursor = vi.fn().mockResolvedValue(undefined);

    const range1Promise = poller.processLedgerRange(
      100,
      110,
      fetchRange1,
      processEvent,
      updateCursor,
    );

    let stopResolved = false;
    const stopPromise = poller.stop().then(() => {
      stopResolved = true;
    });

    await Promise.resolve();
    expect(stopResolved).toBe(false);

    const fetchRange2 = vi.fn().mockResolvedValue([]);
    const range2Result = await poller.processLedgerRange(
      111,
      120,
      fetchRange2,
      processEvent,
      updateCursor,
    );
    expect(range2Result.success).toBe(false);
    expect(fetchRange2).not.toHaveBeenCalled();

    resolveFetch(["ev-1", "ev-2"]);
    const range1Result = await range1Promise;
    await stopPromise;

    expect(range1Result).toEqual({ success: true, lastProcessedLedger: 110 });
    expect(processEvent).toHaveBeenCalledTimes(2);
    expect(updateCursor).toHaveBeenCalledWith(110);
    expect(stopResolved).toBe(true);
  });

  it("start() loop stops cleanly without starting another tick after stop()", async () => {
    const poller = new SorobanPoller();
    let ticks = 0;

    const loopPromise = poller.start(async () => {
      ticks++;
      if (ticks === 1) {
        void poller.stop();
      }
      return { success: true, lastProcessedLedger: ticks };
    }, 5_000);

    await loopPromise;
    expect(ticks).toBe(1);
    expect(poller.isStopped()).toBe(true);
  });

  it("should successfully process events and advance cursor", async () => {
    const poller = new SorobanPoller({ retryDelayMs: 1 });
    const fetchEvents = vi.fn().mockResolvedValue([{ id: 1 }]);
    const processEvent = vi.fn().mockResolvedValue(undefined);
    const updateCursor = vi.fn().mockResolvedValue(undefined);

    const result = await poller.processLedgerRange(10, 20, fetchEvents, processEvent, updateCursor);

    expect(result.success).toBe(true);
    expect(result.lastProcessedLedger).toBe(20);
    expect(fetchEvents).toHaveBeenCalledWith(10, 20);
    expect(processEvent).toHaveBeenCalledWith({ id: 1 });
    expect(updateCursor).toHaveBeenCalledWith(20);
  });

  it("should retry on transient errors when fetching events", async () => {
    const poller = new SorobanPoller({ retryDelayMs: 1, maxRetries: 2 });
    let attempts = 0;
    const fetchEvents = vi.fn().mockImplementation(() => {
      attempts++;
      if (attempts === 1) return Promise.reject(new Error("network timeout"));
      return Promise.resolve([{ id: 2 }]);
    });
    const processEvent = vi.fn().mockResolvedValue(undefined);
    const updateCursor = vi.fn().mockResolvedValue(undefined);

    const result = await poller.processLedgerRange(10, 20, fetchEvents, processEvent, updateCursor);

    expect(result.success).toBe(true);
    expect(attempts).toBe(2);
    expect(fetchEvents).toHaveBeenCalledTimes(2);
    expect(processEvent).toHaveBeenCalledWith({ id: 2 });
    expect(updateCursor).toHaveBeenCalledWith(20);
  });

  it("should not advance cursor if handler fails", async () => {
    const poller = new SorobanPoller({ retryDelayMs: 1 });
    const fetchEvents = vi.fn().mockResolvedValue([{ id: 3 }]);
    const processEvent = vi.fn().mockRejectedValue(new Error("Handler failure"));
    const updateCursor = vi.fn();

    const result = await poller.processLedgerRange(10, 20, fetchEvents, processEvent, updateCursor);

    expect(result.success).toBe(false);
    expect(result.error?.message).toBe("Handler failure");
    expect(updateCursor).not.toHaveBeenCalled();
  });
  it("should not advance cursor when a handler returns ok: false", async () => {
    const poller = new SorobanPoller({ retryDelayMs: 1 });
    const registry = new HandlerRegistry();
    registry.register({}, async () => ({ ok: true }));
    registry.register({}, async () => ({
      ok: false,
      error: "handler boom",
      retriable: true,
    }));
    const event: SorobanEventInput = {
      contractId: "CABC123",
      ledger: 15,
      ledgerClosedAt: "2024-01-01T00:00:00Z",
      topic: ["stream_created"],
      data: {},
      id: "event-1",
      pagingToken: "paging-1",
    };
    const fetchEvents = vi.fn().mockResolvedValue([event]);
    const updateCursor = vi.fn().mockResolvedValue(undefined);

    const result = await poller.processLedgerRange(
      10,
      20,
      fetchEvents,
      (e: SorobanEventInput) => poller.dispatchEvent(registry, e),
      updateCursor,
    );

    expect(result.success).toBe(false);
    expect(result.error).toBeInstanceOf(HandlerFailedError);
    expect((result.error as HandlerFailedError).retriable).toBe(true);
    expect(updateCursor).not.toHaveBeenCalled();
  });

  it("marks dispatch non-retriable when any failure is non-retriable", async () => {
    const registry = new HandlerRegistry();
    registry.register({}, async () => ({
      ok: false,
      error: "transient",
      retriable: true,
    }));
    registry.register({}, async () => ({
      ok: false,
      error: "permanent",
      retriable: false,
    }));
    const event: SorobanEventInput = {
      contractId: "CABC123",
      ledger: 15,
      ledgerClosedAt: "2024-01-01T00:00:00Z",
      topic: ["stream_created"],
      data: {},
      id: "event-1",
      pagingToken: "paging-1",
    };

    await expect(registry.dispatchOrThrow(event)).rejects.toMatchObject({
      name: "HandlerFailedError",
      retriable: false,
    });
  });

  it("records events processed, retries, and latest indexed ledger on attached metrics", async () => {
    const metrics = new IndexerMetrics();
    const poller = new SorobanPoller({ retryDelayMs: 1, maxRetries: 2, metrics });
    let attempts = 0;
    const fetchEvents = vi.fn().mockImplementation(() => {
      attempts++;
      if (attempts === 1) return Promise.reject(new Error("503 service unavailable"));
      return Promise.resolve([{ id: 1 }, { id: 2 }]);
    });
    const processEvent = vi.fn().mockResolvedValue(undefined);
    const updateCursor = vi.fn().mockResolvedValue(undefined);

    const result = await poller.processLedgerRange(10, 25, fetchEvents, processEvent, updateCursor);

    expect(result.success).toBe(true);
    const snapshot = metrics.getSnapshot();
    expect(snapshot.eventsProcessed).toBe(2);
    expect(snapshot.retries).toBe(1);
    expect(snapshot.latestIndexedLedger).toBe(25);
    expect(snapshot.lastPollTimestamp).not.toBeNull();
  });

  it("does not update latestIndexedLedger or lastPollTimestamp when a handler fails", async () => {
    const metrics = new IndexerMetrics();
    const poller = new SorobanPoller({ retryDelayMs: 1, metrics });
    const fetchEvents = vi.fn().mockResolvedValue([{ id: 1 }, { id: 2 }]);
    const processEvent = vi
      .fn()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("Handler failure"));
    const updateCursor = vi.fn();

    const result = await poller.processLedgerRange(10, 30, fetchEvents, processEvent, updateCursor);

    expect(result.success).toBe(false);
    const snapshot = metrics.getSnapshot();
    expect(snapshot.eventsProcessed).toBe(1);
    expect(snapshot.latestIndexedLedger).toBeNull();
    expect(snapshot.lastPollTimestamp).toBeNull();
  });

  describe("retry backoff", () => {
    afterEach(() => {
      // NOTE: restoreAllMocks() must not be called here: with the fake clock
      // installed, the setTimeout spy's "original" is the fake clock itself,
      // so restoring it leaves later tests stuck on fake timers.
      vi.useRealTimers();
    });

    it("should increase retry delays exponentially up to maxRetryDelayMs", async () => {
      vi.useFakeTimers();
      const poller = new SorobanPoller({
        retryDelayMs: 100,
        maxRetryDelayMs: 500,
        maxRetries: 5,
        jitter: false,
      });

      const delays: number[] = [];
      const originalSetTimeout = globalThis.setTimeout;
      vi.spyOn(globalThis, "setTimeout").mockImplementation(((fn: () => void, ms?: number) => {
        delays.push(ms ?? 0);
        return originalSetTimeout(fn, 0);
      }) as typeof setTimeout);

      const fetchEvents = vi.fn().mockRejectedValue(new Error("network timeout"));
      const processEvent = vi.fn().mockResolvedValue(undefined);
      const updateCursor = vi.fn().mockResolvedValue(undefined);

      const resultPromise = poller.processLedgerRange(
        10,
        20,
        fetchEvents,
        processEvent,
        updateCursor,
      );
      await vi.runAllTimersAsync();
      const result = await resultPromise;

      expect(result.success).toBe(false);
      expect(fetchEvents).toHaveBeenCalledTimes(6);
      expect(delays).toEqual([100, 200, 400, 500, 500]);
    });

    it("should keep jittered delays within bounds and randomize them", async () => {
      vi.useFakeTimers();
      const poller = new SorobanPoller({
        retryDelayMs: 100,
        maxRetryDelayMs: 400,
        maxRetries: 4,
      });

      const delays: number[] = [];
      const originalSetTimeout = globalThis.setTimeout;
      vi.spyOn(globalThis, "setTimeout").mockImplementation(((fn: () => void, ms?: number) => {
        delays.push(ms ?? 0);
        return originalSetTimeout(fn, 0);
      }) as typeof setTimeout);

      const fetchEvents = vi.fn().mockRejectedValue(new Error("network timeout"));
      const processEvent = vi.fn().mockResolvedValue(undefined);
      const updateCursor = vi.fn().mockResolvedValue(undefined);

      const resultPromise = poller.processLedgerRange(
        10,
        20,
        fetchEvents,
        processEvent,
        updateCursor,
      );
      await vi.runAllTimersAsync();
      await resultPromise;

      expect(delays).toHaveLength(4);
      for (const delay of delays) {
        expect(delay).toBeGreaterThanOrEqual(0);
        expect(delay).toBeLessThanOrEqual(400);
      }
      expect(new Set(delays).size).toBeGreaterThan(1);
    });

    it("should fail immediately without retries for non-transient errors", async () => {
      const poller = new SorobanPoller({ retryDelayMs: 1, maxRetries: 3 });
      const fetchEvents = vi.fn().mockRejectedValue(new Error("invalid ledger range"));
      const processEvent = vi.fn().mockResolvedValue(undefined);
      const updateCursor = vi.fn().mockResolvedValue(undefined);

      const result = await poller.processLedgerRange(
        10,
        20,
        fetchEvents,
        processEvent,
        updateCursor,
      );

      expect(result.success).toBe(false);
      expect(result.error?.message).toBe("invalid ledger range");
      expect(fetchEvents).toHaveBeenCalledTimes(1);
      expect(updateCursor).not.toHaveBeenCalled();
    });

    it.each([
      ["HTTP 429", new Error("Request failed with status 429")],
      [
        "ECONNREFUSED",
        Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:8000"), { code: "ECONNREFUSED" }),
      ],
      ["ETIMEDOUT", Object.assign(new Error("connect ETIMEDOUT"), { code: "ETIMEDOUT" })],
      ["Soroban rate limit code", Object.assign(new Error("rpc error"), { code: -32029 })],
    ])("should treat %s as transient and retry", async (_label, error) => {
      const poller = new SorobanPoller({ retryDelayMs: 1, maxRetries: 2 });
      const fetchEvents = vi
        .fn()
        .mockRejectedValueOnce(error)
        .mockResolvedValueOnce([{ id: 4 }]);
      const processEvent = vi.fn().mockResolvedValue(undefined);
      const updateCursor = vi.fn().mockResolvedValue(undefined);

      const result = await poller.processLedgerRange(
        10,
        20,
        fetchEvents,
        processEvent,
        updateCursor,
      );

      expect(result.success).toBe(true);
      expect(fetchEvents).toHaveBeenCalledTimes(2);
      expect(updateCursor).toHaveBeenCalledWith(20);
    });

    it("should emit structured logs for retries and range completion", async () => {
      const entries: Array<Record<string, unknown>> = [];
      const testLogger = createLogger({
        level: "debug",
        write: (line) => {
          entries.push(JSON.parse(line) as Record<string, unknown>);
        },
      });

      const poller = new SorobanPoller({ retryDelayMs: 1, maxRetries: 1, logger: testLogger });
      const fetchEvents = vi
        .fn()
        .mockRejectedValueOnce(new Error("network timeout"))
        .mockResolvedValueOnce([{ id: 5 }]);
      const processEvent = vi.fn().mockResolvedValue(undefined);
      const updateCursor = vi.fn().mockResolvedValue(undefined);

      const result = await poller.processLedgerRange(
        10,
        20,
        fetchEvents,
        processEvent,
        updateCursor,
      );

      expect(result.success).toBe(true);
      expect(entries.some((e) => e.level === "warn" && e.message === "retry_scheduled")).toBe(true);
      expect(entries.some((e) => e.level === "debug" && e.message === "range_completed")).toBe(
        true,
      );

      const failingPoller = new SorobanPoller({
        retryDelayMs: 1,
        maxRetries: 0,
        logger: testLogger,
      });
      const failingFetch = vi.fn().mockRejectedValue(new Error("network timeout"));
      const failed = await failingPoller.processLedgerRange(
        10,
        20,
        failingFetch,
        processEvent,
        updateCursor,
      );

      expect(failed.success).toBe(false);
      expect(entries.some((e) => e.level === "error" && e.message === "range_failed")).toBe(true);
    });
  });
});
