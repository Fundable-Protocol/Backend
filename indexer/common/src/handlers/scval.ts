import { scValToNative, xdr } from "@stellar/stellar-sdk";

/** Decode a single XDR ScVal (as returned by Soroban RPC) into native JS data. */
export function decodeScVal(value: unknown): unknown {
  if (typeof value !== "string") return value;
  try {
    return scValToNative(xdr.ScVal.fromXDR(value, "base64"));
  } catch {
    // Keep compatibility with already-decoded events and non-XDR string values.
    return value;
  }
}

/** Decode Soroban RPC's base64-encoded topic values and event data. */
export function decodeSorobanEvent<T extends { topic: unknown[]; data: unknown }>(
  event: T,
): T & { topic: unknown[]; data: unknown } {
  return {
    ...event,
    topic: event.topic.map(decodeScVal),
    data: decodeScVal(event.data),
  };
}

/** Convert native ScVal maps and tuples to named fields for event parsing. */
export function decodedRecord(value: unknown, tupleKeys: string[] = []): Record<string, unknown> {
  if (value instanceof Map) return Object.fromEntries(value);
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  if (Array.isArray(value)) {
    return Object.fromEntries(
      tupleKeys.flatMap((key, index) => (index < value.length ? [[key, value[index]]] : [])),
    );
  }
  return {};
}

export function exactString(value: unknown): string | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  return typeof value === "bigint" ? value.toString() : String(value);
}
