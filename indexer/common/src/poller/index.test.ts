import { describe, expect, it, vi } from "vitest";
import { LedgerRetentionError, SorobanPoller } from "./index.js";

function createMockRpcClient(oldestLedger: number, latestLedger?: number) {
  return {
    getHealth: vi.fn().mockResolvedValue({
      status: "healthy",
      oldestLedger,
      ...(latestLedger !== undefined ? { latestLedger } : {}),
    }),
  };
}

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

  describe("ledger retention window checks", () => {
    it("allows startup and polling when start ledger is inside the retention window", async () => {
      const rpcClient = createMockRpcClient(100, 500);
      const logger = { warn: vi.fn() };
      const poller = new SorobanPoller({ retryDelayMs: 1, rpcClient, logger });

      const startup = await poller.validateStartupLedger({ startLedger: 150 });
      expect(startup).toEqual({
        startLedger: 150,
        requestedStartLedger: 150,
        oldestLedger: 100,
        latestLedger: 500,
        clamped: false,
        skippedLedgers: 0,
      });

      // Exact boundary (startLedger === oldestLedger) is also inside the window
      const boundary = await poller.validateStartLedger(100);
      expect(boundary.startLedger).toBe(100);
      expect(boundary.clamped).toBe(false);
      expect(boundary.skippedLedgers).toBe(0);

      const callOrder: string[] = [];
      rpcClient.getHealth.mockImplementation(async () => {
        callOrder.push("getHealth");
        return { status: "healthy", oldestLedger: 100, latestLedger: 500 };
      });
      const fetchEvents = vi.fn().mockImplementation(async () => {
        callOrder.push("fetchEvents");
        return [{ id: "ev-1" }];
      });
      const processEvent = vi.fn().mockResolvedValue(undefined);
      const updateCursor = vi.fn().mockResolvedValue(undefined);

      const poll = await poller.processLedgerRange(
        100,
        150,
        fetchEvents,
        processEvent,
        updateCursor,
      );

      expect(poll).toEqual({
        success: true,
        lastProcessedLedger: 150,
        effectiveStartLedger: 100,
      });
      expect(callOrder).toEqual(["getHealth", "fetchEvents"]);
      expect(fetchEvents).toHaveBeenCalledWith(100, 150);
      expect(updateCursor).toHaveBeenCalledWith(150);
      expect(logger.warn).not.toHaveBeenCalled();
    });

    it("uses storedCursor + 1 on startup even when START_LEDGER is older than oldestLedger", async () => {
      const rpcClient = createMockRpcClient(200, 500);
      const poller = new SorobanPoller({ retryDelayMs: 1, rpcClient });

      // Resuming from cursor 250 means next ledger is 251 (inside window >= 200)
      const check = await poller.validateStartupLedger({
        startLedger: 50,
        storedCursor: 250,
      });

      expect(check.startLedger).toBe(251);
      expect(check.clamped).toBe(false);
      expect(check.skippedLedgers).toBe(0);
    });

    it("resolves startup to latestLedger when neither storedCursor nor startLedger is set", async () => {
      const rpcClient = createMockRpcClient(200, 500);
      const poller = new SorobanPoller({ retryDelayMs: 1, rpcClient });

      const check = await poller.validateStartupLedger();
      expect(check).toEqual({
        startLedger: 500,
        requestedStartLedger: 500,
        oldestLedger: 200,
        latestLedger: 500,
        clamped: false,
        skippedLedgers: 0,
      });
    });

    it("fails fast on startup with LedgerRetentionError by default when START_LEDGER is older than oldestLedger", async () => {
      const rpcClient = createMockRpcClient(5000, 9000);
      const logger = { warn: vi.fn() };
      // Default allowLedgerGap is false — must never skip ledgers silently
      const poller = new SorobanPoller({ retryDelayMs: 1, maxRetries: 3, rpcClient, logger });

      await expect(poller.validateStartupLedger({ startLedger: 1000 })).rejects.toSatisfy(
        (error: unknown) => {
          expect(error).toBeInstanceOf(LedgerRetentionError);
          const err = error as LedgerRetentionError;
          expect(err.requestedLedger).toBe(1000);
          expect(err.oldestLedger).toBe(5000);
          expect(err.skippedLedgers).toBe(4000);
          expect(err.latestLedger).toBe(9000);
          expect(err.message).toMatch(/Start ledger 1000 is older than the Soroban RPC retention/);
          expect(err.message).toMatch(/oldestLedger: 5000/);
          expect(err.message).toMatch(/1000\.\.4999/);
          expect(err.message).toMatch(/ALLOW_LEDGER_GAP=true/);
          expect(err.message).toMatch(/indexer\/README\.md/);
          return true;
        },
      );

      // Must fail fast without retrying or logging a clamp warning
      expect(rpcClient.getHealth).toHaveBeenCalledTimes(1);
      expect(logger.warn).not.toHaveBeenCalled();
    });

    it("fails fast on startup when storedCursor + 1 is older than oldestLedger", async () => {
      const rpcClient = createMockRpcClient(500, 1000);
      const poller = new SorobanPoller({ retryDelayMs: 1, rpcClient });

      // storedCursor=498 => next ledger is 499, which is < 500 (missing 1 ledger)
      await expect(poller.validateStartupLedger({ storedCursor: 498 })).rejects.toSatisfy(
        (error: unknown) => {
          expect(error).toBeInstanceOf(LedgerRetentionError);
          const err = error as LedgerRetentionError;
          expect(err.requestedLedger).toBe(499);
          expect(err.oldestLedger).toBe(500);
          expect(err.skippedLedgers).toBe(1);
          expect(err.message).toMatch(/missing 1 ledger: 499\.\.499/);
          return true;
        },
      );

      // storedCursor=499 => next ledger is 500 === oldestLedger (inside window)
      const boundary = await poller.validateStartupLedger({ storedCursor: 499 });
      expect(boundary.startLedger).toBe(500);
      expect(boundary.clamped).toBe(false);
    });

    it("fails fast before polling without calling fetchEvents or advancing cursor when cursor is older than window", async () => {
      const rpcClient = createMockRpcClient(500, 1000);
      const poller = new SorobanPoller({ retryDelayMs: 1, maxRetries: 3, rpcClient });
      const fetchEvents = vi.fn().mockResolvedValue([{ id: "should-not-run" }]);
      const processEvent = vi.fn();
      const updateCursor = vi.fn();

      await expect(
        poller.processLedgerRange(100, 200, fetchEvents, processEvent, updateCursor),
      ).rejects.toThrow(LedgerRetentionError);

      expect(rpcClient.getHealth).toHaveBeenCalledTimes(1);
      expect(fetchEvents).not.toHaveBeenCalled();
      expect(processEvent).not.toHaveBeenCalled();
      expect(updateCursor).not.toHaveBeenCalled();
    });

    it("fails fast on a subsequent poll if RPC oldestLedger overtakes the cursor mid-run", async () => {
      const rpcClient = {
        getHealth: vi
          .fn()
          .mockResolvedValueOnce({ status: "healthy", oldestLedger: 100, latestLedger: 200 })
          .mockResolvedValueOnce({ status: "healthy", oldestLedger: 250, latestLedger: 400 }),
      };
      const poller = new SorobanPoller({ retryDelayMs: 1, rpcClient });
      const fetchEvents = vi.fn().mockResolvedValue([]);
      const processEvent = vi.fn().mockResolvedValue(undefined);
      const updateCursor = vi.fn().mockResolvedValue(undefined);

      // Poll 1: cursor 100 is inside window [100, 200]
      const first = await poller.processLedgerRange(
        100,
        110,
        fetchEvents,
        processEvent,
        updateCursor,
      );
      expect(first.success).toBe(true);
      expect(updateCursor).toHaveBeenCalledWith(110);

      // Poll 2: cursor 111 is now behind oldestLedger 250
      await expect(
        poller.processLedgerRange(111, 120, fetchEvents, processEvent, updateCursor),
      ).rejects.toThrow(LedgerRetentionError);

      expect(fetchEvents).toHaveBeenCalledTimes(1);
      expect(updateCursor).toHaveBeenCalledTimes(1);
    });

    it("clamps start ledger forward and logs a loud warning on startup when ALLOW_LEDGER_GAP=true", async () => {
      const rpcClient = createMockRpcClient(5000, 9000);
      const logger = { warn: vi.fn() };
      const poller = new SorobanPoller({
        retryDelayMs: 1,
        rpcClient,
        allowLedgerGap: true,
        logger,
      });

      const result = await poller.validateStartupLedger({ startLedger: 1000 });

      expect(result).toEqual({
        startLedger: 5000,
        requestedStartLedger: 1000,
        oldestLedger: 5000,
        latestLedger: 9000,
        clamped: true,
        skippedLedgers: 4000,
      });
      expect(logger.warn).toHaveBeenCalledTimes(1);
      const warning = logger.warn.mock.calls[0]?.[0] as string;
      expect(warning).toMatch(/ALLOW_LEDGER_GAP=true/);
      expect(warning).toMatch(/1000/);
      expect(warning).toMatch(/5000/);
      expect(warning).toMatch(/4000 ledgers/);
      expect(warning).toMatch(/1000\.\.4999/);
    });

    it("clamps startLedger during polling when ALLOW_LEDGER_GAP=true and endLedger >= oldestLedger", async () => {
      const rpcClient = createMockRpcClient(150, 300);
      const logger = { warn: vi.fn() };
      const poller = new SorobanPoller({
        retryDelayMs: 1,
        rpcClient,
        allowLedgerGap: true,
        logger,
      });
      const fetchEvents = vi.fn().mockResolvedValue([{ id: "ev-clamped" }]);
      const processEvent = vi.fn().mockResolvedValue(undefined);
      const updateCursor = vi.fn().mockResolvedValue(undefined);

      const result = await poller.processLedgerRange(
        100,
        200,
        fetchEvents,
        processEvent,
        updateCursor,
      );

      expect(result).toEqual({
        success: true,
        lastProcessedLedger: 200,
        effectiveStartLedger: 150,
        clampedFromLedger: 100,
        skippedLedgers: 50,
      });
      expect(fetchEvents).toHaveBeenCalledWith(150, 200);
      expect(processEvent).toHaveBeenCalledWith({ id: "ev-clamped" });
      expect(updateCursor).toHaveBeenCalledWith(200);
      expect(logger.warn).toHaveBeenCalledTimes(1);
    });

    it("clamps endLedger to oldestLedger when entire requested range is older than window and ALLOW_LEDGER_GAP=true", async () => {
      const rpcClient = createMockRpcClient(500, 900);
      const logger = { warn: vi.fn() };
      const poller = new SorobanPoller({
        retryDelayMs: 1,
        rpcClient,
        allowLedgerGap: true,
        logger,
      });
      const fetchEvents = vi.fn().mockResolvedValue([{ id: "ev-500" }]);
      const processEvent = vi.fn().mockResolvedValue(undefined);
      const updateCursor = vi.fn().mockResolvedValue(undefined);

      const result = await poller.processLedgerRange(
        100,
        150,
        fetchEvents,
        processEvent,
        updateCursor,
      );

      expect(result).toEqual({
        success: true,
        lastProcessedLedger: 500,
        effectiveStartLedger: 500,
        clampedFromLedger: 100,
        skippedLedgers: 400,
      });
      // Range must never be inverted (500, 150); both clamp to 500
      expect(fetchEvents).toHaveBeenCalledWith(500, 500);
      expect(processEvent).toHaveBeenCalledWith({ id: "ev-500" });
      expect(updateCursor).toHaveBeenCalledWith(500);
      expect(logger.warn).toHaveBeenCalledTimes(1);
    });

    it("logs to console.warn by default when clamping without a custom logger", async () => {
      const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
      try {
        const rpcClient = createMockRpcClient(300, 600);
        const poller = new SorobanPoller({
          retryDelayMs: 1,
          rpcClient,
          allowLedgerGap: true,
        });

        const check = await poller.validateStartLedger(250);
        expect(check.clamped).toBe(true);
        expect(check.startLedger).toBe(300);
        expect(warnSpy).toHaveBeenCalledTimes(1);
        expect(warnSpy.mock.calls[0]?.[0]).toMatch(/ALLOW_LEDGER_GAP=true/);
      } finally {
        warnSpy.mockRestore();
      }
    });

    it("retries transient getHealth failures before evaluating retention", async () => {
      const rpcClient = {
        getHealth: vi
          .fn()
          .mockRejectedValueOnce(new Error("network timeout"))
          .mockResolvedValueOnce({ status: "healthy", oldestLedger: 100, latestLedger: 200 }),
      };
      const poller = new SorobanPoller({ retryDelayMs: 1, maxRetries: 2, rpcClient });
      const fetchEvents = vi.fn().mockResolvedValue([]);
      const processEvent = vi.fn().mockResolvedValue(undefined);
      const updateCursor = vi.fn().mockResolvedValue(undefined);

      const result = await poller.processLedgerRange(
        120,
        130,
        fetchEvents,
        processEvent,
        updateCursor,
      );

      expect(result.success).toBe(true);
      expect(rpcClient.getHealth).toHaveBeenCalledTimes(2);
      expect(fetchEvents).toHaveBeenCalledWith(120, 130);
    });

    it("does not advance cursor if handler fails after clamping", async () => {
      const rpcClient = createMockRpcClient(200, 400);
      const logger = { warn: vi.fn() };
      const poller = new SorobanPoller({
        retryDelayMs: 1,
        rpcClient,
        allowLedgerGap: true,
        logger,
      });
      const fetchEvents = vi.fn().mockResolvedValue([{ id: "bad-event" }]);
      const processEvent = vi.fn().mockRejectedValue(new Error("DB write failed"));
      const updateCursor = vi.fn();

      const result = await poller.processLedgerRange(
        100,
        250,
        fetchEvents,
        processEvent,
        updateCursor,
      );

      expect(result.success).toBe(false);
      expect(result.error?.message).toBe("DB write failed");
      expect(updateCursor).not.toHaveBeenCalled();
    });
  });
});
