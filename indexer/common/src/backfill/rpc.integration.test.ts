import { describe, expect, it } from "vitest";
import { fetchLedgerEvents } from "./rpc.js";
import { validateBackfillOptions } from "./runner.js";

const rpcUrl = process.env.INDEXER_TEST_RPC_URL;
const ids = process.env.INDEXER_TEST_CONTRACT_IDS;
const from = process.env.INDEXER_TEST_FROM;
const to = process.env.INDEXER_TEST_TO;

describe.runIf(Boolean(rpcUrl && ids && from && to))("Soroban RPC integration", () => {
  it("fetches and orders events within the requested range", async () => {
    if (!rpcUrl || !ids || !from || !to) throw new Error("RPC test settings are required");
    const options = validateBackfillOptions({
      domain: "streams",
      from: Number(from),
      to: Number(to),
      batchSize: 100,
    });
    const contracts = ids
      .split(",")
      .map((id) => id.trim())
      .filter(Boolean);
    const events = await fetchLedgerEvents(rpcUrl, contracts, options.from, options.to);
    expect(events.length).toBeGreaterThan(0);
    expect(new Set(events.map((event) => event.id)).size).toBe(events.length);
    for (const [index, event] of events.entries()) {
      expect(event.ledger).toBeGreaterThanOrEqual(options.from);
      expect(event.ledger).toBeLessThanOrEqual(options.to);
      expect(contracts).toContain(event.contractId);
      if (index > 0) expect(event.ledger).toBeGreaterThanOrEqual(events[index - 1]?.ledger ?? 0);
    }
  }, 60000);
});
