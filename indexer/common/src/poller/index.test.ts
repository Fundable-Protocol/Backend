import { afterEach, describe, expect, it, test, vi } from "vitest";
import { createLogger } from "../logger/index.js";
import { IndexerMetrics } from "../server/metrics.js";
import { SorobanPoller } from "./index.js";

describe("SorobanPoller graceful stop", () => {
  test("waits for an in-flight ledger range to finish and prevents new ranges after stop()", async () => {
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

    // While range 1 is still in flight, stop() has not resolved yet.
    await Promise.resolve();
    expect(stopResolved).toBe(false);

    // Calling processLedgerRange after stop() must not start any new range.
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

    // Complete range 1 — cursor advances and stop() resolves cleanly.
    resolveFetch(["ev-1", "ev-2"]);
    const range1Result = await range1Promise;
    await stopPromise;

    expect(range1Result).toEqual({ success: true, lastProcessedLedger: 110 });
    expect(processEvent).toHaveBeenCalledTimes(2);
    expect(updateCursor).toHaveBeenCalledWith(110);
    expect(stopResolved).toBe(true);
  });

  test("start() loop stops cleanly without starting another tick after stop()", async () => {
    const poller = new SorobanPoller();
    let ticks = 0;

    const loopPromise = poller.start(async () => {
      ticks++;
      if (ticks === 1) {
        // Trigger stop during the first tick; no second tick should ever run.
        void poller.stop();
      }
      return { success: true, lastProcessedLedger: ticks };
    }, 5_000);

    await loopPromise;
    expect(ticks).toBe(1);
    expect(poller.isStopped()).toBe(true);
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
      vi.restoreAllMocks();
      vi.useRealTimers();
    });

    it("should increase retry delays exponentially up to maxRetryDelayMs", async () => {
      const poller = new SorobanPoller({
        retryDelayMs: 100,
        maxRetryDelayMs: 500,
        maxRetries: 5,
        jitter: false,
      });

      const delays: number[] = [];
      vi.spyOn(globalThis, "setTimeout").mockImplementation(((fn: () => void, ms?: number) => {
        delays.push(ms ?? 0);
        fn();
        return 0 as unknown as ReturnType<typeof setTimeout>;
      }) as typeof setTimeout);

      const fetchEvents = vi.fn().mockRejectedValue(new Error("network timeout"));
      const processEvent = vi.fn().mockResolvedValue(undefined);
      const updateCursor = vi.fn().mockResolvedValue(undefined);

      const result = await poller.processLedgerRange(
        10,
        20,
        fetchEvents,
        processEvent,
        updateCursor,
      );
      const result = await poller.processLedgerRange(10, 20, fetchEvents, processEvent, updateCursor);

      expect(result.success).toBe(false);
      expect(fetchEvents).toHaveBeenCalledTimes(6);
      expect(delays).toEqual([100, 200, 400, 500, 500]);
    });

    it("should keep jittered delays within bounds and randomize them", async () => {
      const poller = new SorobanPoller({
        retryDelayMs: 100,
        maxRetryDelayMs: 400,
        maxRetries: 4,
      });

      const delays: number[] = [];
      vi.spyOn(globalThis, "setTimeout").mockImplementation(((fn: () => void, ms?: number) => {
        delays.push(ms ?? 0);
        fn();
        return 0 as unknown as ReturnType<typeof setTimeout>;
      }) as typeof setTimeout);

      const fetchEvents = vi.fn().mockRejectedValue(new Error("network timeout"));
      const processEvent = vi.fn().mockResolvedValue(undefined);
      const updateCursor = vi.fn().mockResolvedValue(undefined);

      await poller.processLedgerRange(10, 20, fetchEvents, processEvent, updateCursor);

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
