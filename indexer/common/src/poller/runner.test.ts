import { nativeToScVal, type rpc } from "@stellar/stellar-sdk";
import { describe, expect, it, vi } from "vitest";
import { fetchContractEvents } from "../rpc/client.js";
import { type EventPollingOptions, EventPollingRunner } from "./runner.js";

function event(ledger: number, id = "100-1"): rpc.Api.EventResponse {
  return {
    id,
    pagingToken: id,
    ledger,
    ledgerClosedAt: "2026-01-01T00:00:00Z",
    type: "contract",
    inSuccessfulContractCall: true,
    txHash: "transaction",
    contractId: { contractId: () => "CABC" },
    topic: [nativeToScVal("stream_created", { type: "symbol" })],
    value: nativeToScVal({ streamId: "stream-1" }),
  } as unknown as rpc.Api.EventResponse;
}

function setup(lastLedgerSeq: bigint | null = 10n) {
  const cursorStore = {
    getCursor: vi.fn().mockResolvedValue({ lastLedgerSeq }),
    initializeCursor: vi.fn().mockImplementation(async (_source, _domain, seq: bigint) => ({
      lastLedgerSeq: seq,
    })),
    updateCursor: vi.fn().mockResolvedValue(undefined),
  };
  const registry = { dispatch: vi.fn().mockResolvedValue([{ ok: true }]) };
  const fetchEvents = vi.fn().mockResolvedValue({
    events: [event(11)],
    latestLedger: 20,
    pagesFetched: 1,
    hasMore: false,
  });
  const options: EventPollingOptions = {
    source: "testnet",
    domain: "streams",
    contractIds: ["CABC"],
    cursorStore,
    registry,
    startLedger: 5,
    batchSize: 3,
    fetchEvents,
    getLatestLedger: async () => 20,
  };
  return { cursorStore, registry, fetchEvents, options };
}

describe("EventPollingRunner", () => {
  it("resumes after the stored ledger, dispatches decoded events and advances after success", async () => {
    const { cursorStore, registry, fetchEvents, options } = setup();
    const result = await new EventPollingRunner(options).pollOnce();
    expect(result).toEqual({ success: true, lastProcessedLedger: 13 });
    expect(cursorStore.getCursor).toHaveBeenCalledWith("testnet", "streams");
    expect(fetchEvents).toHaveBeenCalledWith(11, 13);
    expect(registry.dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        contractId: "CABC",
        ledger: 11,
        topic: ["stream_created"],
        data: expect.objectContaining({
          streamId: "stream-1",
          transactionHash: "transaction",
        }),
      }),
    );
    expect(cursorStore.updateCursor).toHaveBeenCalledWith("testnet", "streams", 13n);
    expect(registry.dispatch.mock.invocationCallOrder[0]).toBeLessThan(
      cursorStore.updateCursor.mock.invocationCallOrder[0] ?? 0,
    );
  });

  it("initializes a missing cursor from the inclusive starting ledger", async () => {
    const { cursorStore, fetchEvents, options } = setup();
    cursorStore.getCursor.mockResolvedValue(null);
    fetchEvents.mockResolvedValue({
      events: [],
      latestLedger: 20,
      pagesFetched: 1,
      hasMore: false,
    });
    expect(await new EventPollingRunner(options).pollOnce()).toEqual({
      success: true,
      lastProcessedLedger: 7,
    });
    expect(cursorStore.initializeCursor).toHaveBeenCalledWith("testnet", "streams", 4n);
    expect(fetchEvents).toHaveBeenCalledWith(5, 7);
  });

  it("does not fetch or advance when caught up", async () => {
    const { cursorStore, fetchEvents, options } = setup(20n);
    expect(await new EventPollingRunner(options).pollOnce()).toEqual({
      success: true,
      lastProcessedLedger: 20,
    });
    expect(fetchEvents).not.toHaveBeenCalled();
    expect(cursorStore.updateCursor).not.toHaveBeenCalled();
  });

  it("does not advance after a failed handler or incomplete range", async () => {
    const { cursorStore, registry, fetchEvents, options } = setup();
    registry.dispatch.mockResolvedValueOnce([{ ok: false, error: "failed", retriable: true }]);
    const runner = new EventPollingRunner(options);
    expect((await runner.pollOnce()).success).toBe(false);
    expect(cursorStore.updateCursor).not.toHaveBeenCalled();
    fetchEvents.mockResolvedValueOnce({
      events: [],
      latestLedger: 20,
      pagesFetched: 100,
      hasMore: true,
    });
    expect((await runner.pollOnce()).success).toBe(false);
    expect(cursorStore.updateCursor).not.toHaveBeenCalled();
  });

  it("does not advance on RPC or cursor write failure", async () => {
    const { cursorStore, fetchEvents, options } = setup();
    fetchEvents.mockRejectedValueOnce(new Error("RPC unavailable"));
    const runner = new EventPollingRunner(options);
    expect((await runner.pollOnce()).error?.message).toBe("RPC unavailable");
    expect(cursorStore.updateCursor).not.toHaveBeenCalled();
    cursorStore.updateCursor.mockRejectedValueOnce(new Error("database unavailable"));
    expect((await runner.pollOnce()).error?.message).toBe("database unavailable");
  });

  it("uses the RPC wrapper for a bounded range with mocked RPC", async () => {
    const { cursorStore, registry, options } = setup();
    const getEvents = vi.fn().mockResolvedValue({
      events: [event(11), event(14, "100-2")],
      latestLedger: 20,
    });
    options.fetchEvents = (startLedger, endLedger) =>
      fetchContractEvents({
        contractIds: ["CABC"],
        startLedger,
        endLedger,
        client: { getEvents, getLatestLedger: vi.fn(), getHealth: vi.fn() },
      });
    expect((await new EventPollingRunner(options).pollOnce()).success).toBe(true);
    expect(getEvents).toHaveBeenCalledWith(expect.objectContaining({ startLedger: 11 }));
    expect(registry.dispatch).toHaveBeenCalledTimes(1);
    expect(cursorStore.updateCursor).toHaveBeenCalledWith("testnet", "streams", 13n);
  });

  it("stops the loop on abort", async () => {
    const { options } = setup();
    const controller = new AbortController();
    const runner = new EventPollingRunner(options);
    const onError = vi.fn(() => controller.abort());
    controller.abort();
    await runner.run({ intervalMs: 10, signal: controller.signal, onError });
    expect(onError).not.toHaveBeenCalled();
  });
});
