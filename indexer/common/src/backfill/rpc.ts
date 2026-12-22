import { scValToNative, xdr } from "@stellar/stellar-sdk";
import { z } from "zod";
import type { SorobanEventInput } from "../handlers/types.js";

const rawEventSchema = z.object({
  id: z.string().min(1),
  ledger: z.number().int().positive(),
  ledgerClosedAt: z.string(),
  contractId: z.string().min(1),
  txHash: z.string().min(1),
  topic: z.array(z.string()),
  value: z.string(),
  pagingToken: z.string().optional(),
  inSuccessfulContractCall: z.boolean().optional(),
});

const responseSchema = z.object({
  result: z
    .object({
      latestLedger: z.number().int(),
      events: z.array(rawEventSchema),
      cursor: z.string().optional(),
    })
    .optional(),
  error: z.object({ message: z.string() }).optional(),
});

/** Fetch an inclusive range from a Stellar RPC endpoint, following event pages. */
export async function fetchLedgerEvents(
  rpcUrl: string,
  contractIds: string[],
  start: number,
  end: number,
): Promise<SorobanEventInput[]> {
  if (!contractIds.length) throw new Error("At least one contract ID is required");
  const filters = [];
  for (let i = 0; i < contractIds.length; i += 5) {
    filters.push({ type: "contract", contractIds: contractIds.slice(i, i + 5) });
  }
  if (filters.length > 5) throw new Error("At most 25 contract IDs are supported per domain");
  const events: SorobanEventInput[] = [];
  let cursor: string | undefined;
  const seenCursors = new Set<string>();
  while (true) {
    const params = cursor
      ? { filters, pagination: { cursor, limit: 100 } }
      : { filters, startLedger: start, endLedger: end + 1, pagination: { limit: 100 } };
    const response = await fetch(rpcUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getEvents", params }),
    });
    if (!response.ok) throw new Error(`Soroban RPC returned HTTP ${response.status}`);
    const body = responseSchema.parse(await response.json());
    if (body.error) throw new Error(`Soroban RPC: ${body.error.message}`);
    if (!body.result) throw new Error("Soroban RPC returned no result");
    if (body.result.latestLedger < end)
      throw new Error("Requested range extends beyond the latest ledger");
    const page = body.result.events;
    for (const event of page) {
      if (event.ledger < start || event.ledger > end || event.inSuccessfulContractCall === false)
        continue;
      const decoded = scValToNative(xdr.ScVal.fromXDR(event.value, "base64")) as unknown;
      const data =
        decoded !== null && typeof decoded === "object" && !Array.isArray(decoded)
          ? { ...decoded, transactionHash: event.txHash }
          : decoded;
      events.push({
        id: event.id,
        ledger: event.ledger,
        ledgerClosedAt: event.ledgerClosedAt,
        contractId: event.contractId,
        pagingToken: event.pagingToken ?? event.id,
        topic: event.topic.map((topic) =>
          String(scValToNative(xdr.ScVal.fromXDR(topic, "base64"))),
        ),
        data,
      });
    }
    if (!page.length || page.some((event) => event.ledger > end)) break;
    const last = page[page.length - 1];
    const next = body.result.cursor ?? last?.pagingToken ?? last?.id;
    if (!next || seenCursors.has(next)) throw new Error("Soroban RPC pagination did not advance");
    seenCursors.add(next);
    cursor = next;
  }
  return events.sort((a, b) => a.ledger - b.ledger || a.id.localeCompare(b.id));
}
