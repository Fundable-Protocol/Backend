import { xdr } from "@stellar/stellar-sdk";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchLedgerEvents } from "./rpc.js";

const topic = xdr.ScVal.scvSymbol("stream_created").toXDR("base64");
const value = xdr.ScVal.scvMap([]).toXDR("base64");
const event = {
  id: "0000000000000000010-0000000001",
  ledger: 10,
  ledgerClosedAt: "2024-01-01T00:00:00Z",
  contractId: "C1",
  txHash: "tx1",
  topic: [topic],
  value,
  pagingToken: "page1",
};

afterEach(() => vi.unstubAllGlobals());

describe("fetchLedgerEvents", () => {
  it("follows pages and preserves transaction identity", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ result: { latestLedger: 20, events: [event] } }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ result: { latestLedger: 20, events: [] } }),
      });
    vi.stubGlobal("fetch", fetchMock);
    const events = await fetchLedgerEvents("https://rpc.example", ["C1"], 10, 12);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      ledger: 10,
      topic: ["stream_created"],
      data: { transactionHash: "tx1" },
    });
    expect(JSON.parse(fetchMock.mock.calls[0]?.[1].body).params).toMatchObject({
      startLedger: 10,
      endLedger: 13,
    });
    expect(JSON.parse(fetchMock.mock.calls[1]?.[1].body).params).toMatchObject({
      pagination: { cursor: "page1" },
    });
  });

  it("rejects ranges beyond the latest available ledger", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ result: { latestLedger: 9, events: [] } }),
      }),
    );
    await expect(fetchLedgerEvents("https://rpc.example", ["C1"], 10, 12)).rejects.toThrow(
      "latest ledger",
    );
  });

  it("rejects a repeated page cursor", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ result: { latestLedger: 20, events: [event] } }),
      }),
    );
    await expect(fetchLedgerEvents("https://rpc.example", ["C1"], 10, 12)).rejects.toThrow(
      "pagination",
    );
  });
});
