import { describe, expect, it } from "vitest";
import { MalformedEventIdError, deriveEventIndex } from "./event-index.js";
import type { SorobanEventInput } from "./types.js";
const event = (id: string): SorobanEventInput => ({
  id,
  contractId: "C123",
  ledger: 1,
  ledgerClosedAt: "",
  topic: [],
  data: null,
  pagingToken: "",
});
describe("deriveEventIndex", () => {
  it("parses Soroban paging-token IDs", () =>
    expect(deriveEventIndex(event("0000000523986165760-0000000001"))).toBe(1));
  it("preserves a zero index", () =>
    expect(deriveEventIndex(event("0000000523986165760-0000000000"))).toBe(0));
  it.each(["", "not-an-id", "123", "123-abc", "123-9007199254740992", "123-1-extra"])(
    "rejects malformed ID %s",
    (id) => expect(() => deriveEventIndex(event(id))).toThrow(MalformedEventIdError),
  );
});
