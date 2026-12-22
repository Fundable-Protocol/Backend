import type { rpc } from "@stellar/stellar-sdk";
import { describe, expect, it, vi } from "vitest";
import {
  checkRpcHealth,
  createSorobanClient,
  fetchContractEvents,
  getLatestLedgerSequence,
  type SorobanRpcClientLike,
} from "./client.js";

function makeEvent(id: string, ledger: number): rpc.Api.EventResponse {
  return {
    id,
    ledger,
    ledgerClosedAt: "2026-12-20T00:00:00Z",
    pagingToken: id,
    type: "contract",
    inSuccessfulContractCall: true,
    txHash: `tx-${id}`,
  } as unknown as rpc.Api.EventResponse;
}

describe("RPC Client Wrapper", () => {
  it("should create a client with the provided URL", () => {
    const url = "https://soroban-testnet.stellar.org";
    const client = createSorobanClient(url);
    expect(client.serverURL.toString()).toBe("https://soroban-testnet.stellar.org/");
  });

  it("should create a client from an IndexerConfig object", () => {
    const client = createSorobanClient({ sorobanRpcUrl: "https://soroban-mainnet.stellar.org" });
    expect(client.serverURL.toString()).toBe("https://soroban-mainnet.stellar.org/");
  });

  it("should use the default configuration if no URL is provided", () => {
    const client = createSorobanClient();
    expect(client.serverURL.toString()).toBe("https://soroban-testnet.stellar.org/");
  });
});

describe("fetchContractEvents", () => {
  it("paginates across multiple pages using cursor after the initial startLedger request", async () => {
    const getEvents = vi
      .fn<SorobanRpcClientLike["getEvents"]>()
      .mockResolvedValueOnce({
        events: [makeEvent("ev-1", 100), makeEvent("ev-2", 101)],
        latestLedger: 120,
        cursor: "cursor-page-2",
      } as unknown as rpc.Api.GetEventsResponse)
      .mockResolvedValueOnce({
        events: [makeEvent("ev-3", 102), makeEvent("ev-4", 103)],
        latestLedger: 120,
        cursor: "cursor-page-3",
      } as unknown as rpc.Api.GetEventsResponse)
      .mockResolvedValueOnce({
        events: [makeEvent("ev-5", 104)],
        latestLedger: 120,
        cursor: "cursor-page-4",
      } as unknown as rpc.Api.GetEventsResponse);

    const mockClient: SorobanRpcClientLike = {
      getEvents,
      getLatestLedger: vi.fn(),
      getHealth: vi.fn(),
    };

    const result = await fetchContractEvents({
      contractIds: ["CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM"],
      startLedger: 100,
      topics: [["AAAADwAAAAZzdHJlYW0AAA=="]],
      limit: 2,
      client: mockClient,
    });

    expect(result.events.map((e) => e.id)).toEqual(["ev-1", "ev-2", "ev-3", "ev-4", "ev-5"]);
    expect(result.pagesFetched).toBe(3);
    expect(result.cursor).toBe("cursor-page-4");
    expect(result.latestLedger).toBe(120);
    expect(result.hasMore).toBe(false);

    // Page 1 sends startLedger without cursor.
    expect(getEvents).toHaveBeenNthCalledWith(1, {
      startLedger: 100,
      filters: [
        {
          type: "contract",
          contractIds: ["CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM"],
          topics: [["AAAADwAAAAZzdHJlYW0AAA=="]],
        },
      ],
      limit: 2,
    });

    // Page 2 and 3 send cursor without startLedger (per Soroban RPC spec).
    expect(getEvents).toHaveBeenNthCalledWith(2, {
      cursor: "cursor-page-2",
      filters: [
        {
          type: "contract",
          contractIds: ["CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM"],
          topics: [["AAAADwAAAAZzdHJlYW0AAA=="]],
        },
      ],
      limit: 2,
    });
    expect(getEvents).toHaveBeenNthCalledWith(3, {
      cursor: "cursor-page-3",
      filters: [
        {
          type: "contract",
          contractIds: ["CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM"],
          topics: [["AAAADwAAAAZzdHJlYW0AAA=="]],
        },
      ],
      limit: 2,
    });
  });

  it("filters events past endLedger and stops paginating immediately", async () => {
    const getEvents = vi.fn<SorobanRpcClientLike["getEvents"]>().mockResolvedValueOnce({
      events: [makeEvent("ev-1", 100), makeEvent("ev-2", 105), makeEvent("ev-3", 106)],
      latestLedger: 150,
      cursor: "cursor-next",
    } as unknown as rpc.Api.GetEventsResponse);

    const result = await fetchContractEvents({
      contractIds: ["CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM"],
      startLedger: 100,
      endLedger: 105,
      limit: 3,
      client: { getEvents, getLatestLedger: vi.fn(), getHealth: vi.fn() },
    });

    expect(result.events.map((e) => e.id)).toEqual(["ev-1", "ev-2"]);
    expect(result.pagesFetched).toBe(1);
    expect(result.hasMore).toBe(false);
    expect(getEvents).toHaveBeenCalledTimes(1);
  });

  it("stops cleanly when RPC returns a stalled cursor to prevent infinite loops", async () => {
    const getEvents = vi
      .fn<SorobanRpcClientLike["getEvents"]>()
      .mockResolvedValueOnce({
        events: [makeEvent("ev-1", 100), makeEvent("ev-2", 101)],
        latestLedger: 120,
        cursor: "same-cursor",
      } as unknown as rpc.Api.GetEventsResponse)
      .mockResolvedValueOnce({
        events: [makeEvent("ev-3", 102), makeEvent("ev-4", 103)],
        latestLedger: 120,
        cursor: "same-cursor",
      } as unknown as rpc.Api.GetEventsResponse);

    const result = await fetchContractEvents({
      contractIds: ["CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM"],
      startLedger: 100,
      limit: 2,
      client: { getEvents, getLatestLedger: vi.fn(), getHealth: vi.fn() },
    });

    expect(result.events.map((e) => e.id)).toEqual(["ev-1", "ev-2", "ev-3", "ev-4"]);
    expect(result.pagesFetched).toBe(2);
    expect(result.hasMore).toBe(false);
    expect(getEvents).toHaveBeenCalledTimes(2);
  });

  it("stops at maxPages and reports hasMore=true when more pages remain", async () => {
    const getEvents = vi
      .fn<SorobanRpcClientLike["getEvents"]>()
      .mockResolvedValueOnce({
        events: [makeEvent("ev-1", 100), makeEvent("ev-2", 101)],
        latestLedger: 120,
        cursor: "cursor-2",
      } as unknown as rpc.Api.GetEventsResponse)
      .mockResolvedValueOnce({
        events: [makeEvent("ev-3", 102), makeEvent("ev-4", 103)],
        latestLedger: 120,
        cursor: "cursor-3",
      } as unknown as rpc.Api.GetEventsResponse);

    const result = await fetchContractEvents({
      contractIds: ["CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM"],
      startLedger: 100,
      limit: 2,
      maxPages: 2,
      client: { getEvents, getLatestLedger: vi.fn(), getHealth: vi.fn() },
    });

    expect(result.events.map((e) => e.id)).toEqual(["ev-1", "ev-2", "ev-3", "ev-4"]);
    expect(result.pagesFetched).toBe(2);
    expect(result.cursor).toBe("cursor-3");
    expect(result.hasMore).toBe(true);
  });

  it("validates required inputs and ledger bounds", async () => {
    const mockClient: SorobanRpcClientLike = {
      getEvents: vi.fn(),
      getLatestLedger: vi.fn(),
      getHealth: vi.fn(),
    };

    await expect(
      fetchContractEvents({ contractIds: [], startLedger: 1, client: mockClient }),
    ).rejects.toThrow(/at least one contractId/);

    await expect(
      fetchContractEvents({ contractIds: ["CABC"], client: mockClient }),
    ).rejects.toThrow(/either startLedger or cursor/);

    await expect(
      fetchContractEvents({
        contractIds: ["CABC"],
        startLedger: 200,
        endLedger: 100,
        client: mockClient,
      }),
    ).rejects.toThrow(/endLedger \(100\) must be >= startLedger \(200\)/);
  });
});

describe("getLatestLedgerSequence & checkRpcHealth", () => {
  it("returns latest ledger sequence from getLatestLedger()", async () => {
    const getLatestLedger = vi.fn().mockResolvedValue({
      id: "ledger-hash",
      protocolVersion: 22,
      sequence: 543210,
    });

    const seq = await getLatestLedgerSequence({ getLatestLedger });
    expect(seq).toBe(543210);
    expect(getLatestLedger).toHaveBeenCalledTimes(1);
  });

  it("returns healthy status payload when getHealth() succeeds", async () => {
    const getHealth = vi.fn().mockResolvedValue({
      status: "healthy",
      latestLedger: 543210,
      oldestLedger: 525930,
      ledgerRetentionWindow: 17280,
    });

    const health = await checkRpcHealth({ getHealth });
    expect(health).toEqual({
      healthy: true,
      status: "healthy",
      latestLedger: 543210,
      oldestLedger: 525930,
      ledgerRetentionWindow: 17280,
    });
  });

  it("returns unhealthy status with error message when getHealth() throws", async () => {
    const getHealth = vi.fn().mockRejectedValue(new Error("ECONNREFUSED"));

    const health = await checkRpcHealth({ getHealth });
    expect(health).toEqual({
      healthy: false,
      status: "unhealthy",
      error: "ECONNREFUSED",
    });
  });
});
