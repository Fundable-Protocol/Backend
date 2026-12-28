import { scValToNative, xdr } from "@stellar/stellar-sdk";
import type { SorobanEventInput } from "../handlers/types.js";

function normalizeNativeValue(value: unknown): unknown {
  if (typeof value === "bigint") return value.toString();

  if (Array.isArray(value)) {
    return value.map(normalizeNativeValue);
  }

  if (value instanceof Map) {
    return Object.fromEntries(
      [...value.entries()].map(([key, entry]) => [
        String(normalizeNativeValue(key)),
        normalizeNativeValue(entry),
      ]),
    );
  }

  if (value !== null && typeof value === "object") {
    // Stellar SDK Address instances stringify to their canonical StrKey form.
    if (value.constructor?.name === "Address") {
      return value.toString();
    }

    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [key, normalizeNativeValue(entry)]),
    );
  }

  return value;
}

function decodeScVal(encoded: string): unknown {
  try {
    const scVal = xdr.ScVal.fromXDR(encoded, "base64");
    return normalizeNativeValue(scValToNative(scVal));
  } catch (error) {
    throw new Error(
      `Invalid Soroban ScVal XDR: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

/**
 * Decode the base64 XDR ScVal topics returned by Soroban getEvents.
 * Integer values are normalized to decimal strings to avoid precision loss.
 */
export function decodeTopics(event: Pick<SorobanEventInput, "topic">): unknown[] {
  return event.topic.map((topic) =>
    typeof topic === "string" ? decodeScVal(topic) : topic,
  );
}

/**
 * Decode the base64 XDR ScVal event value returned by Soroban getEvents.
 */
export function decodeValue(event: { data: unknown; topic?: unknown }): unknown {
  if (typeof event.data !== "string") {
    throw new Error("Soroban event data must be a base64-encoded ScVal XDR string");
  }

  return decodeScVal(event.data);
}
