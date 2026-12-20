import { describe, expect, it, vi } from "vitest";
import { createSorobanClient, getRpcHealth, getRpcOldestLedger } from "./client.js";

describe("RPC Client Wrapper", () => {
  it("should create a client with the provided URL", () => {
    const url = "https://soroban-testnet.stellar.org";
    const client = createSorobanClient(url);
    expect(client.serverURL.toString()).toBe("https://soroban-testnet.stellar.org/");
  });

  it("should use the default configuration if no URL is provided", () => {
    const client = createSorobanClient();
    expect(client.serverURL.toString()).toBe("https://soroban-testnet.stellar.org/");
  });

  describe("getRpcHealth and getRpcOldestLedger", () => {
    it("parses status, oldestLedger, latestLedger, and ledgerRetentionWindow", async () => {
      const mockClient = {
        getHealth: vi.fn().mockResolvedValue({
          status: "healthy",
          oldestLedger: 100_000,
          latestLedger: 117_280,
          ledgerRetentionWindow: 17_280,
        }),
      };

      const health = await getRpcHealth(mockClient);
      expect(health).toEqual({
        status: "healthy",
        oldestLedger: 100_000,
        latestLedger: 117_280,
        ledgerRetentionWindow: 17_280,
      });

      const oldest = await getRpcOldestLedger(mockClient);
      expect(oldest).toBe(100_000);
    });

    it("omits optional fields when absent from getHealth response", async () => {
      const mockClient = {
        getHealth: vi.fn().mockResolvedValue({
          status: "healthy",
          oldestLedger: 42,
        }),
      };

      const health = await getRpcHealth(mockClient);
      expect(health).toEqual({
        status: "healthy",
        oldestLedger: 42,
      });
      expect("latestLedger" in health).toBe(false);
      expect("ledgerRetentionWindow" in health).toBe(false);
    });

    it("throws when RPC status is not healthy", async () => {
      const mockClient = {
        getHealth: vi.fn().mockResolvedValue({
          status: "unhealthy",
          oldestLedger: 100,
        }),
      };

      await expect(getRpcHealth(mockClient)).rejects.toThrow(
        /Soroban RPC is not healthy \(status: unhealthy\)/,
      );
    });

    it("throws when oldestLedger is missing or invalid", async () => {
      for (const payload of [
        { status: "healthy" },
        { status: "healthy", oldestLedger: 0 },
        { status: "healthy", oldestLedger: -5 },
        { status: "healthy", oldestLedger: 12.5 },
        { status: "healthy", oldestLedger: "100" },
      ]) {
        const mockClient = {
          getHealth: vi.fn().mockResolvedValue(payload),
        };
        await expect(getRpcHealth(mockClient)).rejects.toThrow(/missing a valid oldestLedger/);
      }
    });

    it("throws when getHealth returns null or lacks status", async () => {
      await expect(getRpcHealth({ getHealth: vi.fn().mockResolvedValue(null) })).rejects.toThrow(
        /invalid response/,
      );
      await expect(
        getRpcHealth({ getHealth: vi.fn().mockResolvedValue({ oldestLedger: 10 }) }),
      ).rejects.toThrow(/missing status/);
    });
  });
});
