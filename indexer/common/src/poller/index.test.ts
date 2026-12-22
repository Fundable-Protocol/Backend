import { describe, expect, it, vi } from "vitest";
import { HandlerFailedError, HandlerRegistry } from "../handlers/registry.js";
import type { SorobanEventInput } from "../handlers/types.js";
import { IndexerMetrics } from "../server/metrics.js";
import { SorobanPoller } from "./index.js";

describe("SorobanPoller", () => {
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
      (e) => poller.dispatchEvent(registry, e),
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
});
