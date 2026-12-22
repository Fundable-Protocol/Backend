import type { EntityManager } from "typeorm";
import { describe, expect, it, vi } from "vitest";
import { type EventIdentity, withEventTransaction } from "./transactional.js";
import type { EventHandler, SorobanEventInput } from "./types.js";

const event: SorobanEventInput = {
  contractId: "C1",
  ledger: 10,
  ledgerClosedAt: "2024-01-01T00:00:00Z",
  topic: ["stream_created"],
  data: { tx_hash: "tx1" },
  id: "0000000000000000010-0000000001",
  pagingToken: "page",
};

function makeStore() {
  const claimed = new Set<string>();
  return {
    async processOnce(identity: EventIdentity, work: (manager: EntityManager) => Promise<void>) {
      const key = JSON.stringify(identity);
      if (claimed.has(key)) return false;
      claimed.add(key);
      try {
        await work({} as EntityManager);
        return true;
      } catch (error) {
        claimed.delete(key);
        throw error;
      }
    },
  };
}

describe("transactional event handling", () => {
  it("runs overlapping live and backfill handlers once", async () => {
    const store = makeStore();
    const write = vi.fn(async () => ({ ok: true as const }));
    const fallback: EventHandler = async () => {
      throw new Error("unexpected fallback");
    };
    const live = withEventTransaction(store, fallback, () => write);
    const backfill = withEventTransaction(store, fallback, () => write);
    expect(await Promise.all([live(event), backfill(event)])).toEqual([{ ok: true }, { ok: true }]);
    expect(write).toHaveBeenCalledTimes(1);
  });

  it("preserves handler errors and permits retry after rollback", async () => {
    const store = makeStore();
    const write = vi
      .fn<EventHandler>()
      .mockResolvedValueOnce({ ok: false, error: "failed", retriable: true })
      .mockResolvedValueOnce({ ok: true });
    const handler = withEventTransaction(store, write, () => write);
    expect(await handler(event)).toEqual({ ok: false, error: "failed", retriable: true });
    expect(await handler(event)).toEqual({ ok: true });
    expect(write).toHaveBeenCalledTimes(2);
  });

  it("rejects invalid identities before claiming", async () => {
    const store = { processOnce: vi.fn() };
    const fallback: EventHandler = async () => ({ ok: true });
    const handler = withEventTransaction(store, fallback, () => fallback);
    expect(await handler({ ...event, id: "invalid" })).toMatchObject({
      ok: false,
      retriable: false,
    });
    expect(store.processOnce).not.toHaveBeenCalled();
  });

  it("supports existing lightweight stores", async () => {
    const fallback: EventHandler = async () => ({ ok: true });
    expect(withEventTransaction({}, fallback, () => fallback)).toBe(fallback);
  });
});
