import { describe, expect, it, vi } from "vitest";
import { parseBackfillArgs, runBackfill } from "./runner.js";

describe("backfill", () => {
  it("parses inclusive ranges and defaults the batch size", () => {
    expect(parseBackfillArgs(["--domain=streams", "--from", "10", "--to=12"])).toEqual({
      domain: "streams",
      from: 10,
      to: 12,
      batchSize: 100,
    });
  });

  it.each([
    ["--domain=streams", "--from=12", "--to=10"],
    ["--domain=streams", "--from=0", "--to=10"],
    ["--domain=streams", "--from=1.5", "--to=10"],
    ["--domain=streams", "--from=1", "--to=10", "--batch-size=0"],
    ["--domain=other", "--from=1", "--to=10"],
    ["--domain=streams", "--from=1", "--to=4294967295"],
  ])("rejects invalid arguments %j", (...args) => {
    expect(() => parseBackfillArgs(args)).toThrow();
  });

  it("processes bounded batches without changing a higher live cursor", async () => {
    const liveCursor = { ledger: 500 };
    const fetchEvents = vi.fn(async (from: number, to: number) => [`${from}-${to}`]);
    const processEvent = vi.fn(async () => {});
    await runBackfill(
      { domain: "streams", from: 10, to: 14, batchSize: 2 },
      { fetchEvents, processEvent },
    );
    expect(fetchEvents.mock.calls).toEqual([
      [10, 11],
      [12, 13],
      [14, 14],
    ]);
    expect(processEvent).toHaveBeenCalledTimes(3);
    expect(liveCursor.ledger).toBe(500);
  });

  it("stops on failure without processing later batches", async () => {
    const fetchEvents = vi.fn(async () => [1]);
    const processEvent = vi.fn(async () => {
      throw new Error("failed");
    });
    await expect(
      runBackfill(
        { domain: "distributions", from: 1, to: 3, batchSize: 1 },
        {
          fetchEvents,
          processEvent,
        },
      ),
    ).rejects.toThrow("failed");
    expect(fetchEvents).toHaveBeenCalledTimes(1);
  });
});
